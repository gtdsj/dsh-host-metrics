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
import { VmStatReader } from './vm-stat.js'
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
  #includeHostname
  #snapshot = null
  #previousCpu = null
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

  /**
   * @param options Sampler options from the plugin config.
   */
  constructor(options, vmStat = process.platform === 'darwin' ? new VmStatReader() : null) {
    this.#vmStat = vmStat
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

    const [memory, disk, networkTotal, cgroup, thermal] = await Promise.all([
      attempt(readMemory, null),
      attempt(() => readDisk(this.#diskPath), null),
      attempt(readNetwork, null),
      attempt(readCgroup, null),
      this.#readThermal(),
    ])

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

    const cores = cpus.length || 1
    const load = readLoad(cores)
    const snapshot = {
      v: 1,
      sampledAt,
      intervalMs: this.#intervalMs,
      host: this.#static,
      cpu: {
        usagePct: cpuStats?.usagePct ?? null,
        perCore: cpuStats?.perCore ?? [],
        load: load?.values ?? null,
        loadPct: load?.normalizedPct ?? null,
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

async function readCgroup() {
  const memoryMax = await readText('/sys/fs/cgroup/memory.max')
    ?? await readText('/sys/fs/cgroup/memory/memory.limit_in_bytes')
  const memoryCurrent = await readText('/sys/fs/cgroup/memory.current')
    ?? await readText('/sys/fs/cgroup/memory/memory.usage_in_bytes')
  const cpuMax = await readText('/sys/fs/cgroup/cpu.max')

  let cpuQuotaCores = cpuMax === null ? null : parseCpuMax(cpuMax)
  if (cpuQuotaCores === null) {
    const quota = await readText('/sys/fs/cgroup/cpu/cpu.cfs_quota_us')
    const period = await readText('/sys/fs/cgroup/cpu/cpu.cfs_period_us')
    if (quota !== null && period !== null) {
      cpuQuotaCores = parseQuotaCores(quota.trim(), period.trim())
    }
  }

  const memoryLimitBytes = memoryMax === null ? null : parseCgroupMemoryMax(memoryMax)
  const memoryUsedBytes = parseBytes(memoryCurrent)
  if (cpuQuotaCores === null && memoryLimitBytes === null && memoryUsedBytes === null) {
    return null
  }
  return {
    cpuQuotaCores,
    memoryLimitBytes,
    memoryUsedBytes,
    memoryUsedPct:
      memoryUsedBytes !== null && memoryLimitBytes !== null
        ? round1(clamp((memoryUsedBytes / memoryLimitBytes) * 100, 0, 999))
        : null,
    source: memoryMax === null && cpuMax === null ? 'v1-or-absent' : 'v2',
  }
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
