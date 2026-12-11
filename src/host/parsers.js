/**
 * Pure parsers and delta helpers behind the sampler. Kept free of I/O so the
 * Linux text formats can be unit-tested without touching the host.
 */

const KIB = 1024

/**
 * Parse /proc/meminfo into byte values.
 * @param text File contents.
 * @returns Memory summary, or null when MemTotal is missing.
 */
export function parseMeminfo(text) {
  if (typeof text !== 'string') return null
  const values = Object.create(null)
  for (const line of text.split('\n')) {
    const match = /^([A-Za-z_()]+):\s+(\d+)(?:\s+(kB))?\s*$/.exec(line.trim())
    if (!match) continue
    values[match[1]] = Number(match[2]) * (match[3] ? KIB : 1)
  }
  const totalBytes = values.MemTotal
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) return null

  const freeBytes = values.MemFree ?? 0
  const buffersBytes = values.Buffers ?? 0
  const cachedBytes = values.Cached ?? 0
  const availableBytes = clamp(
    Number.isFinite(values.MemAvailable)
      ? values.MemAvailable
      : freeBytes + buffersBytes + cachedBytes,
    0,
    totalBytes,
  )
  const usedBytes = totalBytes - availableBytes
  const swapTotalBytes = values.SwapTotal ?? 0
  const swapFreeBytes = values.SwapFree ?? 0
  const swapUsedBytes = Math.max(0, swapTotalBytes - swapFreeBytes)

  return {
    totalBytes,
    freeBytes,
    availableBytes,
    usedBytes,
    usedPct: round1((usedBytes / totalBytes) * 100),
    buffersBytes,
    cachedBytes,
    swapTotalBytes,
    swapFreeBytes,
    swapUsedBytes,
    swapUsedPct: swapTotalBytes > 0 ? round1((swapUsedBytes / swapTotalBytes) * 100) : 0,
  }
}

/**
 * Parse /proc/net/dev and aggregate every non-loopback interface.
 * @param text File contents.
 * @returns Totals plus the interfaces, or null when none can be used.
 */
export function parseNetDev(text) {
  if (typeof text !== 'string') return null
  const interfaces = []
  let rxBytes = 0
  let txBytes = 0

  for (const line of text.split('\n')) {
    const match = /^\s*(\S+):\s*(.+)$/.exec(line)
    if (!match) continue
    const device = match[1]
    const fields = match[2].trim().split(/\s+/).map(Number)
    if (fields.length < 16 || fields.some(value => !Number.isFinite(value))) continue
    if (device === 'lo') continue
    const rx = fields[0]
    const tx = fields[8]
    rxBytes += rx
    txBytes += tx
    interfaces.push({ name: device, rxBytes: rx, txBytes: tx })
  }

  if (interfaces.length === 0) return null
  return { rxBytes, txBytes, interfaces }
}

/**
 * Parse a cgroup v2 `cpu.max` value ("max 100000" or "150000 100000").
 * @param text File contents.
 * @returns Quota in cores, or null when unlimited/unparsable.
 */
export function parseCpuMax(text) {
  if (typeof text !== 'string') return null
  const [quotaText, periodText] = text.trim().split(/\s+/)
  if (quotaText === 'max' || quotaText === undefined || periodText === undefined) return null
  return parseQuotaCores(quotaText, periodText)
}

/**
 * Convert a v1 quota/period pair to cores.
 * @param quotaText `cpu.cfs_quota_us`
 * @param periodText `cpu.cfs_period_us`
 * @returns Quota in cores, or null for -1/unparsable.
 */
export function parseQuotaCores(quotaText, periodText) {
  const quota = Number(quotaText)
  const period = Number(periodText)
  if (!Number.isFinite(quota) || !Number.isFinite(period) || quota <= 0 || period <= 0) return null
  return round1(quota / period)
}

/**
 * Parse a cgroup memory limit (`memory.max` or v1 `memory.limit_in_bytes`).
 * Cgroup v1 encodes "unlimited" as a huge sentinel; treat that as absent.
 * @param text File contents.
 * @returns Bytes, or null when unlimited/unparsable.
 */
export function parseCgroupMemoryMax(text) {
  if (typeof text !== 'string') return null
  const trimmed = text.trim()
  if (trimmed === 'max') return null
  const value = Number(trimmed)
  if (!Number.isFinite(value) || value <= 0 || value >= 2 ** 50) return null
  return value
}

/**
 * Convert a thermal-zone millidegree reading to Celsius.
 * @param text File contents.
 * @returns Celsius, or null for disengaged/unparsable sensors.
 */
export function parseThermalTemp(text) {
  if (typeof text !== 'string') return null
  const raw = Number(text.trim())
  if (!Number.isFinite(raw) || raw <= 0) return null
  const celsius = raw / 1000
  return celsius > 0 && celsius < 200 ? round1(celsius) : null
}

/**
 * Read cumulative CPU times from os.cpus() into a comparable shape.
 * iowait is counted as idle, matching common top/htop accounting.
 * @param cpus `os.cpus()` result.
 * @returns Per-core idle/total counters.
 */
export function cpuSnapshot(cpus) {
  if (!Array.isArray(cpus)) return []
  return cpus.map((cpu) => {
    const times = cpu?.times ?? {}
    const idle = (times.idle ?? 0) + (times.iowait ?? 0)
    const total = idle
      + (times.user ?? 0)
      + (times.nice ?? 0)
      + (times.sys ?? 0)
      + (times.irq ?? 0)
      + (times.softirq ?? 0)
      + (times.steal ?? 0)
    return { idle, total }
  })
}

/**
 * Compute utilization between two cumulative CPU snapshots.
 * @param previous Earlier snapshot.
 * @param next Later snapshot.
 * @returns Usage percentage plus per-core percentages, or null.
 */
export function cpuUsage(previous, next) {
  if (!Array.isArray(previous) || !Array.isArray(next)) return null
  if (previous.length === 0 || previous.length !== next.length) return null

  const perCore = []
  let idleDelta = 0
  let totalDelta = 0
  for (let index = 0; index < next.length; index += 1) {
    const idle = next[index].idle - previous[index].idle
    const total = next[index].total - previous[index].total
    if (total <= 0) {
      perCore.push(0)
      continue
    }
    const busy = Math.max(0, total - idle)
    idleDelta += Math.max(0, idle)
    totalDelta += total
    perCore.push(round1(clamp((busy / total) * 100, 0, 100)))
  }
  if (totalDelta <= 0) return null
  return {
    usagePct: round1(clamp((1 - idleDelta / totalDelta) * 100, 0, 100)),
    perCore,
  }
}

/**
 * Clamp a finite number into a range; anything else becomes 0.
 * @param value Candidate.
 * @param low Lower bound.
 * @param high Upper bound.
 */
export function clamp(value, low, high) {
  if (!Number.isFinite(value)) return low
  return Math.min(high, Math.max(low, value))
}

/**
 * Round to one decimal place.
 * @param value Candidate.
 */
export function round1(value) {
  return Math.round(value * 10) / 10
}