/**
 * Cgroup discovery, container-aware memory and CPU accounting.
 *
 * The cgroup hierarchy is not always mounted at its own root: a systemd
 * service sees its full path from /proc/self/cgroup, while a container may
 * already be mounted at its own cgroup. Resolve the current directory from
 * both /proc files instead of assuming /sys/fs/cgroup/<memory.max>.
 */

import path from 'node:path'
import { clamp, round1 } from './parsers.js'

export const CGROUP_ROOT = '/sys/fs/cgroup'

/**
 * Parse /proc/self/cgroup into the paths of the controllers the plugin reads.
 * @param text File contents.
 * @returns Paths for the unified v2 hierarchy and the v1 memory/CPU controllers.
 */
export function parseCgroupMembership(text) {
  const membership = {
    unified: null,
    memory: null,
    cpu: null,
    cpuacct: null,
    cpuset: null,
  }
  if (typeof text !== 'string') return membership
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    if (line === '') continue
    const first = line.indexOf(':')
    const second = line.indexOf(':', first + 1)
    if (first < 0 || second < 0) continue
    const hierarchy = line.slice(0, first)
    const controllers = line.slice(first + 1, second)
    const cgroupPath = line.slice(second + 1) || '/'
    if (hierarchy === '0' && controllers === '') {
      if (membership.unified === null) membership.unified = cgroupPath
      continue
    }
    const names = controllers.split(',')
    if (membership.memory === null && names.includes('memory')) membership.memory = cgroupPath
    if (membership.cpu === null && names.includes('cpu')) membership.cpu = cgroupPath
    if (membership.cpuacct === null && names.includes('cpuacct')) membership.cpuacct = cgroupPath
    if (membership.cpuset === null && names.includes('cpuset')) membership.cpuset = cgroupPath
  }
  return membership
}

/**
 * Parse /proc/self/mountinfo and keep the cgroup mounts relevant to memory and
 * CPU. The mount root matters because a container often sees its cgroup as a
 * bind mount whose root is already the container path.
 * @param text File contents.
 * @returns Mount points plus roots for v2, v1 memory and v1 CPU.
 */
export function parseCgroupMounts(text) {
  const mounts = {
    unified: null,
    memory: null,
    cpu: null,
    cpuacct: null,
    cpuset: null,
  }
  if (typeof text !== 'string') return mounts
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    if (line === '') continue
    const fields = line.split(' ')
    const separator = fields.indexOf('-')
    if (separator < 0 || fields.length < separator + 4) continue
    const root = unescapeMountPath(fields[3])
    const point = unescapeMountPath(fields[4])
    const fsType = fields[separator + 1]
    if (fsType === 'cgroup2') {
      if (mounts.unified === null) mounts.unified = { point, root }
      continue
    }
    if (fsType !== 'cgroup') continue
    const controllers = (fields[separator + 3] ?? '').split(',')
    if (mounts.memory === null && controllers.includes('memory')) {
      mounts.memory = { point, root }
    }
    if (mounts.cpu === null && controllers.includes('cpu')) {
      mounts.cpu = { point, root }
    }
    if (mounts.cpuacct === null && controllers.includes('cpuacct')) {
      mounts.cpuacct = { point, root }
    }
    if (mounts.cpuset === null && controllers.includes('cpuset')) {
      mounts.cpuset = { point, root }
    }
  }
  return mounts
}

/**
 * Resolve the filesystem directory of the calling process inside one cgroup
 * mount. Returns null when the mount root does not contain the process path.
 * @param mount `{ point, root }` from mountinfo.
 * @param membershipPath Path from /proc/self/cgroup.
 */
export function resolveCgroupDir(mount, membershipPath) {
  return resolveCgroupMount(mount, membershipPath)?.dir ?? null
}

/**
 * Resolve the mount point and process-relative path inside one cgroup mount.
 * @param mount `{ point, root }` from mountinfo.
 * @param membershipPath Path from /proc/self/cgroup.
 * @returns `{ point, dir, relative }`, or null when the path is outside the mount.
 */
export function resolveCgroupMount(mount, membershipPath) {
  if (!mount || typeof mount.point !== 'string' || mount.point === '') return null
  const base = trimSlashes(path.posix.normalize(mount.point))
  if (!base.startsWith('/')) return null

  const root = trimSlashes(normalizeCgroupPath(mount.root))
  let relative = trimSlashes(normalizeCgroupPath(membershipPath))
  if (root !== '/') {
    if (relative === root) relative = '/'
    else if (relative.startsWith(`${root}/`)) relative = relative.slice(root.length)
    else return null
  }

  const dir = trimSlashes(path.posix.normalize(path.posix.join(base, relative)))
  if (dir !== base && !dir.startsWith(`${base}/`)) return null
  return { point: base, dir, relative }
}

/**
 * List the current cgroup and every visible ancestor up to the mount root.
 * The first entry is the leaf (the process's own cgroup); the last is the
 * mount root (often the container root inside a container).
 * @param mount `{ point, root }` from mountinfo.
 * @param membershipPath Path from /proc/self/cgroup.
 * @returns Chain of `{ dir, relative }`, leaf first.
 */
export function cgroupChain(mount, membershipPath) {
  const resolved = resolveCgroupMount(mount, membershipPath)
  if (!resolved) return []
  const chain = []
  let relative = resolved.relative
  for (;;) {
    const dir = trimSlashes(path.posix.normalize(path.posix.join(resolved.point, relative)))
    chain.push({ dir, relative })
    if (relative === '/') break
    const parent = path.posix.dirname(relative)
    relative = parent === '.' ? '/' : parent
  }
  return chain
}

/**
 * Choose the directory for each hierarchy. Mounts win when present; the
 * conventional locations are only a fallback for systems without mountinfo.
 * @param membership Result of parseCgroupMembership.
 * @param mounts Result of parseCgroupMounts.
 */
export function cgroupLocations(membership = {}, mounts = {}) {
  const pick = (mount, fallback, member) =>
    resolveCgroupDir(mount ?? { point: fallback, root: '/' }, member ?? '/')
  return {
    unified: pick(mounts.unified, CGROUP_ROOT, membership.unified),
    memory: pick(mounts.memory, `${CGROUP_ROOT}/memory`, membership.memory),
    cpu: pick(mounts.cpu, `${CGROUP_ROOT}/cpu`, membership.cpu),
    cpuacct: pick(mounts.cpuacct, `${CGROUP_ROOT}/cpuacct`, membership.cpuacct),
    cpuset: pick(mounts.cpuset, `${CGROUP_ROOT}/cpuset`, membership.cpuset),
  }
}

/**
 * Parse a CPU list such as `0-3,8,10-11` into a count.
 * @param text File contents.
 * @returns Number of CPUs, or null for an empty or malformed list.
 */
export function parseCpuListCount(text) {
  if (typeof text !== 'string' || text.trim() === '') return null
  const cpus = new Set()
  for (const part of text.trim().split(',')) {
    const value = part.trim()
    if (value === '') continue
    const match = /^(\d+)(?:-(\d+))?$/.exec(value)
    if (!match) return null
    const start = Number(match[1])
    const end = match[2] === undefined ? start : Number(match[2])
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) return null
    if (end - start > 65536) return null
    for (let cpu = start; cpu <= end; cpu += 1) cpus.add(cpu)
  }
  return cpus.size > 0 ? cpus.size : null
}

/**
 * Read `usage_usec` from a cgroup v2 cpu.stat file.
 * @param text File contents.
 * @returns Cumulative microseconds, or null.
 */
export function parseCgroupCpuStat(text) {
  if (typeof text !== 'string') return null
  for (const line of text.split('\n')) {
    const [key, raw] = line.trim().split(/\s+/)
    if (key !== 'usage_usec') continue
    const value = Number(raw)
    if (Number.isFinite(value) && value >= 0) return value
  }
  return null
}

/**
 * CPU percentage between two cumulative cgroup usage readings.
 * @param previous Earlier `{ scope, usageMicros, at }`.
 * @param current Current `{ scope, usageMicros, capacityCores }`.
 * @param at Current wall-clock time in milliseconds.
 * @returns Percentage of the effective CPU capacity, or null without a baseline.
 */
export function cgroupCpuPercent(previous, current, at) {
  if (!previous || !current || previous.scope !== current.scope) return null
  const capacity = finitePositive(current.capacityCores)
  if (capacity === null) return null
  const elapsedMs = at - previous.at
  const deltaMicros = current.usageMicros - previous.usageMicros
  if (!(elapsedMs > 0) || !(deltaMicros >= 0)) return null
  const usedCores = deltaMicros / 1000 / elapsedMs
  return round1(clamp((usedCores / capacity) * 100, 0, 100))
}

/**
 * Read the reclaimable file cache from a memory.stat file. v1 exposes
 * total_inactive_file including descendants; v2 only has inactive_file.
 * @param text File contents.
 * @returns Bytes, or null when no usable counter exists.
 */
export function parseCgroupInactiveFile(text) {
  if (typeof text !== 'string') return null
  let inactive = null
  let totalInactive = null
  for (const line of text.split('\n')) {
    const [key, raw] = line.trim().split(/\s+/)
    const value = Number(raw)
    if (!Number.isFinite(value) || value < 0) continue
    if (key === 'inactive_file') inactive = value
    else if (key === 'total_inactive_file') totalInactive = value
  }
  return totalInactive ?? inactive
}

/**
 * Memory values that should drive the pill when the process has a finite
 * cgroup limit. Without a finite limit and a current usage reading, keep the
 * host-level memory untouched.
 * @param hostMemory Host-level reading.
 * @param cgroup Cgroup reading.
 */
export function effectiveMemory(hostMemory, cgroup) {
  const limit = finitePositive(cgroup?.memoryLimitBytes)
  const usedRaw = finiteNonNegative(cgroup?.memoryUsedBytes)
  if (limit === null || usedRaw === null) return hostMemory

  const hostTotal = finitePositive(hostMemory?.totalBytes)
  const totalBytes = hostTotal === null ? limit : Math.min(limit, hostTotal)
  if (!(totalBytes > 0)) return hostMemory

  const usedBytes = clamp(usedRaw, 0, totalBytes)
  const availableBytes = totalBytes - usedBytes
  const swap = effectiveSwap(cgroup)
  return {
    totalBytes,
    freeBytes: availableBytes,
    availableBytes,
    usedBytes,
    usedPct: round1((usedBytes / totalBytes) * 100),
    buffersBytes: 0,
    cachedBytes: 0,
    swapTotalBytes: swap.totalBytes,
    swapFreeBytes: swap.freeBytes,
    swapUsedBytes: swap.usedBytes,
    swapUsedPct: swap.usedPct,
    source: 'cgroup',
  }
}

function effectiveSwap(cgroup) {
  const totalBytes = finitePositive(cgroup?.memorySwapLimitBytes)
  const usedRaw = finiteNonNegative(cgroup?.memorySwapUsedBytes)
  if (totalBytes === null || usedRaw === null) {
    return { totalBytes: 0, freeBytes: 0, usedBytes: 0, usedPct: 0 }
  }
  const usedBytes = clamp(usedRaw, 0, totalBytes)
  return {
    totalBytes,
    freeBytes: totalBytes - usedBytes,
    usedBytes,
    usedPct: round1((usedBytes / totalBytes) * 100),
  }
}

function finitePositive(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

function finiteNonNegative(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function normalizeCgroupPath(value) {
  if (typeof value !== 'string' || value.trim() === '') return '/'
  const normalized = path.posix.normalize(value.trim())
  return normalized.startsWith('/') ? normalized : `/${normalized}`
}

function trimSlashes(value) {
  return value.length > 1 ? value.replace(/\/+$/, '') : value
}

function unescapeMountPath(value) {
  return String(value).replace(/\\([0-7]{3})/g, (_, code) =>
    String.fromCharCode(Number.parseInt(code, 8)))
}
