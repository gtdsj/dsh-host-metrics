/**
 * Host resource sampler.
 *
 * Samples use Node APIs, /proc and /sys. On macOS active readers share
 * a vm_stat stream. Failures degrade per metric without losing the sample.
 */

import { readdir, readFile, statfs } from 'node:fs/promises'
import os from 'node:os'
import process from 'node:process'
import { TopProcessSampler } from './processes.js'
import { resolveVolumeLabel } from './volume.js'
import { VmStatReader } from './vm-stat.js'
import {
  CGROUP_ROOT,
  cgroupChain,
  cgroupCpuPercent,
  effectiveMemory,
  parseCgroupCpuStat,
  parseCgroupInactiveFile,
  parseCgroupMembership,
  parseCgroupMounts,
  parseCpuListCount,
} from './cgroup.js'
import {
  clamp,
  cpuSnapshot,
  cpuUsage,
  parseCgroupMemoryMax,
  parseCpuMax,
  parseMeminfo,
  parseNetDev,
  parseQuotaCores,
  parseThermalTemp,
  round1,
} from './parsers.js'

const MEMINFO = '/proc/meminfo'
const NETDEV = '/proc/net/dev'

export class MetricsSampler {
  #intervalMs
  #diskPath
  #diskVolume
  #includeHostname
  #snapshot = null
  #previousCpu = null
  #previousCgroupCpu = null
  #previousNetwork = null
  #previousNetworkAt = 0
  #timer = null
  #kick = null
  #inFlight = null
  #stopped = true
  #thermalZones = null
  #vmStat
  #top
  #static
  #cgroupReader

  /**
   * @param options Sampler options from the plugin config.
   * @param cgroupReader Optional reader override for tests.
   */
  constructor(
    options,
    vmStat = process.platform === 'darwin' ? new VmStatReader() : null,
    cgroupReader = null,
  ) {
    this.#vmStat = vmStat
    this.#cgroupReader = typeof cgroupReader === 'function' ? cgroupReader : null
    this.#intervalMs = options.intervalMs
    this.#diskPath = options.diskPath
    this.#includeHostname = options.includeHostname
    this.#static = staticHostInfo(this.#includeHostname)
    // Linux-only and on demand: the fixed tick never scans /proc for processes.
    this.#top = new TopProcessSampler({
      scanMs: options.processScanMs,
      cores: this.#static.cores,
    })
  }

  /**
   * Start sampling. The first tick establishes CPU/network baselines, so those
   * fields are null until the follow-up tick roughly half a second later.
   * @returns Idempotent stop function.
   */
  start() {
    if (!this.#stopped) return () => this.stop()
    this.#stopped = false
    this.#previousCpu = null
    this.#previousCgroupCpu = null
    this.#previousNetwork = null
    this.#previousNetworkAt = 0

    void this.refresh()
    this.#kick = setTimeout(() => {
      this.#kick = null
      void this.refresh()
    }, 500)
    this.#kick.unref?.()
    this.#timer = setInterval(() => {
      void this.refresh()
    }, this.#intervalMs)
    this.#timer.unref?.()
    return () => this.stop()
  }

  /** Stop timers without discarding the last snapshot. */
  stop() {
    this.#stopped = true
    this.#vmStat?.stop()
    if (this.#timer) clearInterval(this.#timer)
    if (this.#kick) clearTimeout(this.#kick)
    this.#timer = null
    this.#kick = null
  }

  /**
   * Sample payload with request-time freshness metadata.
   * @returns Snapshot, or null before the first useful tick.
   */
  /**
   * Snapshot payload with request-time freshness metadata.
   * @param options.topN Rows per ranking list; the Host clamps and defaults it.
   * @returns Snapshot, or null before the first useful tick.
   */
  response(options = {}) {
    if (!this.#snapshot) return null
    const ageMs = Math.max(0, Date.now() - this.#snapshot.sampledAt)
    const memory = this.#vmStat?.current
    return {
      ...this.#snapshot,
      ...(memory ? { memory: { ...this.#snapshot.memory, ...memory } } : {}),
      top: this.#topPayload(options.topN),
      ageMs,
      stale: ageMs > this.#intervalMs * 3,
    }
  }

  /** Only GET requests keep vm_stat alive. Keep the OS fallback in the snapshot. */
  async clientResponse(options = {}) {
    const total = this.#snapshot?.memory?.totalBytes
    if (this.#vmStat && !this.#stopped && total) await this.#vmStat.read(total)
    // The client asks for a ranking only while its panel is expanded and a
    // pressure metric is over the configured threshold.
    if (options.top) await this.#top.sample()
    return this.response({ topN: options.topN })
  }

  /**
   * Threshold and cadence for the client, plus the latest ranking when one
   * exists. Platforms without /proc (or without it readable) report null and
   * the client never renders the section.
   */
  #topPayload(rows) {
    const policy = this.#top.policy()
    if (!policy) return null
    return { ...policy, ...(this.#top.view(rows) ?? { cpu: null, memory: null }) }
  }

  /**
   * Run one sample, coalescing overlapping calls.
   * @returns The in-flight sample.
   */
  async refresh() {
    if (this.#stopped && !this.#snapshot) return null
    if (this.#inFlight) return this.#inFlight
    this.#inFlight = this.#sample()
      .catch(() => null)
      .finally(() => {
        this.#inFlight = null
      })
    return this.#inFlight
  }

  async #sample() {
    const sampledAt = Date.now()
    const cpus = os.cpus()
    const cpuNow = cpuSnapshot(cpus)
    const cpuStats = this.#previousCpu ? cpuUsage(this.#previousCpu, cpuNow) : null
    this.#previousCpu = cpuNow

    const [hostMemory, disk, networkTotal, cgroupRead, thermal] = await Promise.all([
      attempt(readMemory, null),
      attempt(() => this.#readDisk(), null),
      attempt(readNetwork, null),
      attempt(
        () => this.#cgroupReader === null
          ? readCgroup(readText, this.#static.cores || 1)
          : this.#cgroupReader(),
        null,
      ),
      this.#readThermal(),
    ])
    const cgroup = cgroupRead?.cgroup ?? null
    const cgroupCpu = cgroupRead?.cpuUsage ?? null
    const memory = effectiveMemory(hostMemory, cgroup)

    const cores = cpus.length || 1
    let cpuUsagePct = cpuStats?.usagePct ?? null
    let cpuPerCore = cpuStats?.perCore ?? []
    let cpuCapacityCores = cores
    let cpuSource = 'host'
    if (cgroupCpu) {
      cpuSource = 'cgroup'
      cpuCapacityCores = cgroupCpu.capacityCores
      cpuUsagePct = cgroupCpuPercent(
        this.#previousCgroupCpu,
        { ...cgroupCpu, at: sampledAt },
        sampledAt,
      )
      cpuPerCore = []
      this.#previousCgroupCpu = {
        scope: cgroupCpu.scope,
        usageMicros: cgroupCpu.usageMicros,
        at: sampledAt,
      }
    } else {
      this.#previousCgroupCpu = null
    }
    this.#top.setCores(cgroupCpu ? cgroupCpu.capacityCores : cores)

    const network = networkTotal
      ? attachRates(
          networkTotal,
          this.#previousNetwork,
          this.#previousNetworkAt,
          sampledAt,
        )
      : null
    if (networkTotal) {
      this.#previousNetwork = networkTotal
      this.#previousNetworkAt = sampledAt
    }

    const load = readLoad(cores)
    const snapshot = {
      v: 1,
      sampledAt,
      intervalMs: this.#intervalMs,
      host: this.#static,
      cpu: {
        usagePct: cpuUsagePct,
        perCore: cpuPerCore,
        load: load?.values ?? null,
        loadPct: load?.normalizedPct ?? null,
        capacityCores: cpuCapacityCores,
        source: cpuSource,
      },
      memory,
      disk,
      network,
      cgroup,
      thermal,
      process: {
        pid: process.pid,
        rssBytes: process.memoryUsage().rss,
        heapUsedBytes: process.memoryUsage().heapUsed,
        uptimeSec: Math.round(process.uptime()),
      },
      uptimeSec: Math.round(os.uptime()),
    }

    // A sample that was already in flight when stop() ran may finish later;
    // retain it only when it is the first useful snapshot.
    if (!this.#stopped || this.#snapshot === null) this.#snapshot = snapshot
    return snapshot
  }

  async #readThermal() {
    if (this.#thermalZones === null) {
      this.#thermalZones = await attempt(async () => {
        const entries = await readdir('/sys/class/thermal')
        return entries.filter(entry => /^thermal_zone\d+$/.test(entry)).sort()
      }, [])
    }
    if (this.#thermalZones.length === 0) return null

    let hottest = null
    for (const zone of this.#thermalZones) {
      const text = await attempt(
        () => readFile(`/sys/class/thermal/${zone}/temp`, 'utf8'),
        null,
      )
      const celsius = parseThermalTemp(text ?? '')
      if (celsius === null) continue
      if (hottest === null || celsius > hottest.celsius) hottest = { celsius, zone }
    }
    return hottest
  }

  /**
   * Attach the selected volume's identity once per sampler. A failed label
   * lookup leaves the capacities intact and lets the client fall back to the
   * plain "disk" wording.
   */
  async #readDisk() {
    const disk = await readDisk(this.#diskPath)
    if (disk === null) return null
    if (this.#diskVolume === undefined) {
      const label = await resolveVolumeLabel(this.#diskPath).catch(() => null)
      this.#diskVolume = typeof label === 'string' && label.trim() !== ''
        ? label.trim()
        : null
    }
    return { ...disk, volume: this.#diskVolume }
  }
}

/**
 * Read one file, returning null instead of rejecting.
 * @param path File path.
 */
async function readText(path) {
  return attempt(() => readFile(path, 'utf8'), null)
}

async function readMemory() {
  const text = await readText(MEMINFO)
  const parsed = text === null ? null : parseMeminfo(text)
  if (parsed) return { ...parsed, source: 'proc' }
  return readOsMemory()
}

/** Estimate host memory when /proc/meminfo is unavailable. */
export function readOsMemory(system = os, runtime = process) {
  const totalBytes = system.totalmem()
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) return null
  const freeBytes = clamp(system.freemem(), 0, totalBytes)
  let availableBytes = freeBytes
  if (runtime.platform === 'darwin') {
    // libuv also counts inactive and purgeable pages on macOS. On other
    // platforms this API can reflect process limits instead of host memory.
    try {
      availableBytes = clamp(runtime.availableMemory(), freeBytes, totalBytes)
    } catch {
      // Keep the free-memory estimate if the runtime cannot query availability.
    }
  }
  const usedBytes = totalBytes - availableBytes
  return {
    totalBytes,
    freeBytes,
    availableBytes,
    usedBytes,
    usedPct: round1((usedBytes / totalBytes) * 100),
    buffersBytes: 0,
    cachedBytes: 0,
    swapTotalBytes: 0,
    swapFreeBytes: 0,
    swapUsedBytes: 0,
    swapUsedPct: 0,
    source: 'os',
  }
}

async function readDisk(path) {
  const fs = await statfs(path)
  const blockSize = Number(fs.bsize)
  const totalBytes = Number(fs.blocks) * blockSize
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) return null
  const freeBytes = Number(fs.bfree) * blockSize
  const availableBytes = Number(fs.bavail) * blockSize
  const usedBytes = Math.max(0, totalBytes - freeBytes)
  return {
    totalBytes,
    freeBytes,
    availableBytes,
    usedBytes,
    usedPct: round1((usedBytes / totalBytes) * 100),
  }
}

async function readNetwork() {
  const text = await readText(NETDEV)
  return text === null ? null : parseNetDev(text)
}

/**
 * Convert cumulative byte counters into per-second rates.
 * @param total Current counters.
 * @param previous Previous counters.
 * @param previousAt Previous wall-clock timestamp.
 * @param now Current wall-clock timestamp.
 */
function attachRates(total, previous, previousAt, now) {
  const seconds = (now - previousAt) / 1000
  if (!previous || !(seconds > 0)) {
    return { ...total, rxBps: null, txBps: null }
  }
  return {
    ...total,
    rxBps: Math.max(0, round1((total.rxBytes - previous.rxBytes) / seconds)),
    txBps: Math.max(0, round1((total.txBytes - previous.txBytes) / seconds)),
  }
}

/**
 * Read the effective cgroup limits and usage for this process. The limiting
 * cgroup is the highest ancestor with the smallest finite limit, and usage
 * comes from that same cgroup so shared limits count sibling processes too.
 * cgroup v2 is preferred, with the v1 controllers as a fallback. Only file
 * reads are performed.
 * @param read File reader; tests pass a fake map.
 * @param hostCores CPU count used to decide whether a cpuset is restrictive.
 */
export async function readCgroup(read = readText, hostCores = os.cpus().length || 1) {
  const cores = Number.isFinite(hostCores) && hostCores > 0 ? hostCores : 1
  const [membershipText, mountText] = await Promise.all([
    read('/proc/self/cgroup'),
    read('/proc/self/mountinfo'),
  ])
  const membership = parseCgroupMembership(membershipText ?? '')
  const mounts = parseCgroupMounts(mountText ?? '')
  const unifiedChain = chainFor(mounts, membership, 'unified', CGROUP_ROOT)
  const memoryChain = chainFor(mounts, membership, 'memory', `${CGROUP_ROOT}/memory`)
  const cpuChain = chainFor(mounts, membership, 'cpu', `${CGROUP_ROOT}/cpu`)
  const cpuAcctChain = chainFor(mounts, membership, 'cpuacct', `${CGROUP_ROOT}/cpuacct`)
  const cpusetChain = chainFor(mounts, membership, 'cpuset', `${CGROUP_ROOT}/cpuset`)

  const v2Memory = await findFiniteLimit(unifiedChain, read, 'memory.max', parseCgroupMemoryMax)
  let memoryHierarchy = 'v2'
  let memoryChoice = v2Memory.choice
  if (!v2Memory.seen) {
    memoryHierarchy = 'v1'
    memoryChoice = (await findFiniteLimit(
      memoryChain,
      read,
      'memory.limit_in_bytes',
      parseCgroupMemoryMax,
    )).choice
  }

  let memoryLimitBytes = null
  let memoryUsedBytes = null
  let memoryUsedPct = null
  let memorySwapLimitBytes = null
  let memorySwapUsedBytes = null
  if (memoryChoice !== null) {
    memoryLimitBytes = memoryChoice.value
    const dir = memoryChoice.dir
    const v2 = memoryHierarchy === 'v2'
    const currentText = await read(`${dir}/${v2 ? 'memory.current' : 'memory.usage_in_bytes'}`)
    const statText = await read(`${dir}/memory.stat`)
    const memoryCurrentBytes = parseBytes(currentText)
    const inactiveFileBytes = parseCgroupInactiveFile(statText)
    memoryUsedBytes = memoryCurrentBytes === null
      ? null
      : Math.max(0, memoryCurrentBytes - (inactiveFileBytes ?? 0))
    if (memoryUsedBytes !== null) {
      memoryUsedPct = round1(clamp((memoryUsedBytes / memoryLimitBytes) * 100, 0, 100))
    }
    if (v2) {
      const swapMaxText = await read(`${dir}/memory.swap.max`)
      const swapCurrentText = await read(`${dir}/memory.swap.current`)
      memorySwapLimitBytes = swapMaxText === null
        ? null
        : parseCgroupMemoryMax(swapMaxText)
      memorySwapUsedBytes = parseBytes(swapCurrentText)
    } else {
      const memswLimitText = await read(`${dir}/memory.memsw.limit_in_bytes`)
      const memswUsageText = await read(`${dir}/memory.memsw.usage_in_bytes`)
      const memswLimit = memswLimitText === null
        ? null
        : parseCgroupMemoryMax(memswLimitText)
      const memswUsage = parseBytes(memswUsageText)
      if (memswLimit !== null && memswLimit > memoryLimitBytes) {
        memorySwapLimitBytes = memswLimit - memoryLimitBytes
        if (memswUsage !== null && memoryCurrentBytes !== null) {
          memorySwapUsedBytes = Math.max(0, memswUsage - memoryCurrentBytes)
        }
      }
    }
  }

  const v2Quota = await findFiniteLimit(unifiedChain, read, 'cpu.max', parseCpuMax)
  let cpuQuotaChoice = null
  let cpuQuotaHierarchy = null
  if (v2Quota.seen) {
    cpuQuotaChoice = v2Quota.choice
    cpuQuotaHierarchy = 'v2'
  } else {
    const v1Quota = await findQuotaV1(cpuChain, read)
    if (v1Quota.seen) {
      cpuQuotaChoice = v1Quota.choice
      cpuQuotaHierarchy = 'v1'
    }
  }
  if (cpuQuotaChoice !== null) {
    cpuQuotaChoice = { ...cpuQuotaChoice, kind: 'quota', hierarchy: cpuQuotaHierarchy }
  }

  const v2Cpuset = await findCpuset(unifiedChain, read, cores, 'v2')
  let cpusetChoice = null
  if (v2Cpuset.seen) {
    cpusetChoice = v2Cpuset.choice
  } else {
    cpusetChoice = (await findCpuset(cpusetChain, read, cores, 'v1')).choice
  }
  if (cpusetChoice !== null) cpusetChoice = { ...cpusetChoice, kind: 'cpuset' }

  const cpuQuotaCores = cpuQuotaChoice?.value ?? null
  let cpuChoice = cpuQuotaChoice
  if (!cpuChoice || (cpusetChoice !== null && cpusetChoice.value < cpuChoice.value)) {
    cpuChoice = cpusetChoice ?? cpuChoice
  }
  const cpuCapacityCores = cpuChoice === null ? null : Math.min(cpuChoice.value, cores)

  let cpuUsage = null
  if (cpuChoice !== null && cpuCapacityCores !== null) {
    if (cpuChoice.hierarchy === 'v2') {
      const usageMicros = parseCgroupCpuStat(await read(`${cpuChoice.dir}/cpu.stat`))
      if (usageMicros !== null) {
        cpuUsage = {
          scope: `v2:${cpuChoice.dir}`,
          usageMicros,
          capacityCores: cpuCapacityCores,
        }
      }
    } else {
      let usageText = await read(`${cpuChoice.dir}/cpuacct.usage`)
      let usageDir = cpuChoice.dir
      if (usageText === null) {
        usageDir = cpuAcctChain[0]?.dir ?? null
        usageText = usageDir === null ? null : await read(`${usageDir}/cpuacct.usage`)
      }
      const usageNs = parseBytes(usageText)
      if (usageNs !== null) {
        cpuUsage = {
          scope: `v1:${usageDir}`,
          usageMicros: usageNs / 1000,
          capacityCores: cpuCapacityCores,
        }
      }
    }
  }

  if (cpuQuotaCores === null && cpuCapacityCores === null && memoryLimitBytes === null) {
    return null
  }
  return {
    cgroup: {
      cpuQuotaCores,
      cpuCapacityCores,
      memoryLimitBytes,
      memoryUsedBytes,
      memoryUsedPct,
      memorySwapLimitBytes,
      memorySwapUsedBytes,
      source: v2Memory.seen || v2Quota.seen || v2Cpuset.seen ? 'v2' : 'v1-or-absent',
    },
    cpuUsage,
  }
}

function chainFor(mounts, membership, key, fallbackPoint) {
  const mount = mounts[key] ?? { point: fallbackPoint, root: '/' }
  const membershipPath = membership[key] ?? '/'
  return cgroupChain(mount, membershipPath)
}

async function findFiniteLimit(chain, read, file, parse) {
  let choice = null
  let seen = false
  for (const entry of chain) {
    const text = await read(`${entry.dir}/${file}`)
    if (text === null) continue
    seen = true
    const value = parse(text)
    if (value === null) continue
    // Leaf first, so <= intentionally keeps the highest ancestor on ties.
    if (choice === null || value <= choice.value) choice = { ...entry, value }
  }
  return { seen, choice }
}

async function findQuotaV1(chain, read) {
  let choice = null
  let seen = false
  for (const entry of chain) {
    const quotaText = await read(`${entry.dir}/cpu.cfs_quota_us`)
    const periodText = await read(`${entry.dir}/cpu.cfs_period_us`)
    if (quotaText !== null || periodText !== null) seen = true
    if (quotaText === null || periodText === null) continue
    const value = parseQuotaCores(quotaText.trim(), periodText.trim())
    if (value === null) continue
    if (choice === null || value <= choice.value) choice = { ...entry, value }
  }
  return { seen, choice }
}

async function findCpuset(chain, read, hostCores, hierarchy) {
  let choice = null
  let seen = false
  for (const entry of chain) {
    let text = await read(`${entry.dir}/cpuset.cpus.effective`)
    if (text === null && hierarchy === 'v1') {
      text = await read(`${entry.dir}/cpuset.effective_cpus`)
    }
    if (text === null && hierarchy === 'v1') {
      text = await read(`${entry.dir}/cpuset.cpus`)
    }
    if (text === null) continue
    seen = true
    const value = parseCpuListCount(text)
    if (value === null || value >= hostCores) continue
    if (choice === null || value <= choice.value) {
      choice = { ...entry, value, hierarchy }
    }
  }
  return { seen, choice }
}

function parseBytes(text) {
  if (text === null) return null
  const value = Number(text.trim())
  return Number.isFinite(value) && value >= 0 ? value : null
}

function readLoad(cores) {
  if (process.platform === 'win32') return null
  const loadavg = os.loadavg()
  if (!Array.isArray(loadavg) || loadavg.length < 3) return null
  const values = loadavg.slice(0, 3).map(value => Math.max(0, round1(value)))
  return {
    values,
    normalizedPct: round1((values[0] / cores) * 100),
  }
}

function staticHostInfo(includeHostname) {
  const cpus = os.cpus()
  let availableParallelism = cpus.length
  try {
    availableParallelism = os.availableParallelism()
  } catch {
    // Older runtimes and exotic platforms: keep the CPU count.
  }
  return {
    ...(includeHostname ? { hostname: os.hostname() } : {}),
    platform: process.platform,
    arch: process.arch,
    release: os.release(),
    cpuModel: (cpus[0]?.model ?? null)?.trim() || null,
    cores: cpus.length,
    availableParallelism,
    nodeVersion: process.versions.node,
    profile: process.env.DSH_PROFILE ?? null,
  }
}

/**
 * Resolve a promise-producing function to a fallback instead of rejecting.
 * @param fn Function returning a promise.
 * @param fallback Value on failure.
 */
async function attempt(fn, fallback) {
  try {
    return await fn()
  } catch {
    return fallback
  }
}
