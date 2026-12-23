/**
 * Linux process ranking behind the optional top-process strip.
 *
 * The scan reads `/proc/<pid>/stat` only. That single line carries cumulative
 * CPU ticks, the process start time and resident pages; command lines are
 * never read, so arguments (which often hold tokens) cannot reach the page.
 * Two consecutive scans are diffed, so a percentage costs one extra scan on
 * the first request and none when the cached result is still fresh.
 */

import { closeSync, openSync, readSync, readdirSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { round1 } from './parsers.js'

const PROC = '/proc'
// User-visible CPU time is in USER_HZ ticks; Linux keeps that at 100.
const USER_HZ = 100
// /proc/<pid>/stat reports resident pages; 4 KiB is the page size on the
// overwhelming majority of Linux hosts.
const PAGE_BYTES = 4096
// The panel offers 5 or 10 rows by default; the sampler keeps ten so a client
// can raise its count without paying for another scan.
const DEFAULT_TOP_ROWS = 5
const MAX_TOP_ROWS = 10
// A baseline older than this many scan intervals is measured with a fresh
// pair instead of averaging over an idle gap.
const STALE_FACTOR = 3
// Wall time between the two scans of a cold measurement.
const COLD_GAP_MS = 500

/**
 * Parse one `/proc/<pid>/stat` line. The command name sits between the first
 * "(" and the last ")", so it may contain spaces and parentheses.
 * @param text File contents.
 * @returns `{ pid, name, ticks, starttime, rssBytes }`, or null when unparsable.
 */
export function parseProcessStat(text) {
  if (typeof text !== 'string') return null
  const open = text.indexOf('(')
  const close = text.lastIndexOf(')')
  if (open <= 0 || close <= open) return null
  const pid = Number(text.slice(0, open))
  if (!Number.isSafeInteger(pid) || pid <= 0) return null
  const name = cleanName(text.slice(open + 1, close))
  if (name === '') return null
  const fields = text.slice(close + 2).split(' ')
  if (fields.length < 22) return null
  const utime = Number(fields[11])
  const stime = Number(fields[12])
  const starttime = Number(fields[19])
  const rssPages = Number(fields[21])
  if (
    !Number.isFinite(utime) ||
    !Number.isFinite(stime) ||
    !Number.isFinite(starttime) ||
    !Number.isFinite(rssPages)
  ) {
    return null
  }
  return {
    pid,
    name,
    ticks: utime + stime,
    starttime,
    rssBytes: Math.max(0, rssPages) * PAGE_BYTES,
  }
}

/**
 * Rank two consecutive scans. CPU percentages are whole-machine shares, the
 * same unit as the panel's CPU figure: a process pegging one core of two
 * reads 50%, not 100%. Processes without a comparable baseline (new PID, or
 * a PID reused by another start time) are left out of the CPU list.
 * @param previous Earlier scan as `Map<pid, row>`.
 * @param current Later scan as `Map<pid, row>`.
 * @param elapsedSec Wall time between the scans.
 * @param cores Machine CPU count used to normalize the share.
 * @param topN Maximum rows per list.
 * @returns `{ cpu, memory }`, sorted worst first.
 */
export function rankProcesses(previous, current, elapsedSec, cores = 1, topN = MAX_TOP_ROWS) {
  const seconds = Number.isFinite(elapsedSec) && elapsedSec > 0 ? elapsedSec : 0
  const width = Number.isFinite(cores) && cores > 0 ? cores : 1
  const cpu = []
  const memory = []

  for (const row of current.values()) {
    if (row.rssBytes > 0) {
      memory.push({ pid: row.pid, name: row.name, rssBytes: row.rssBytes })
    }
    if (seconds === 0) continue
    const before = previous?.get(row.pid)
    if (!before || before.starttime !== row.starttime) continue
    const ticks = row.ticks - before.ticks
    if (!(ticks > 0)) continue
    const cpuPct = round1((ticks / USER_HZ / seconds / width) * 100)
    if (cpuPct <= 0) continue
    cpu.push({ pid: row.pid, name: row.name, cpuPct })
  }

  cpu.sort((a, b) => b.cpuPct - a.cpuPct)
  memory.sort((a, b) => b.rssBytes - a.rssBytes)
  return { cpu: cpu.slice(0, topN), memory: memory.slice(0, topN) }
}

/**
 * Scan every readable `/proc/<pid>/stat` into a map.
 * @param buffer Reusable read buffer.
 * @returns `Map<pid, row>`; empty when /proc is unavailable.
 */
export function scanProc(buffer = Buffer.alloc(4096)) {
  const rows = new Map()
  let entries
  try {
    entries = readdirSync(PROC)
  } catch {
    return rows
  }
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue
    let fd = -1
    let text = null
    try {
      fd = openSync(`${PROC}/${entry}/stat`, 'r')
      const bytes = readSync(fd, buffer, 0, buffer.length, 0)
      if (bytes > 0) text = buffer.toString('utf8', 0, bytes)
    } catch {
      // A process can exit between readdir and open; skip it.
    } finally {
      if (fd >= 0) closeSync(fd)
    }
    if (text === null) continue
    const row = parseProcessStat(text)
    if (row) rows.set(row.pid, row)
  }
  return rows
}

/**
 * On-demand top-process sampler. Each `sample()` is throttled to `scanMs`;
 * callers outside a request (the fixed tick) never touch /proc.
 */
export class TopProcessSampler {
  #available
  #scanMs
  #topN
  #cores
  #scan
  #now
  #wait
  #previous = null
  #result = null
  #inFlight = null
  #buffer = Buffer.alloc(4096)

  /**
   * @param options Platform, cadence and injected dependencies for tests.
   */
  constructor(options = {}) {
    const platform = options.platform ?? process.platform
    this.#scanMs = bounded(options.scanMs, 500, 60_000, 2_000)
    this.#topN = bounded(options.topN, 1, MAX_TOP_ROWS, MAX_TOP_ROWS)
    this.#cores = bounded(options.cores, 1, 4096, 1)
    this.#now = options.now ?? Date.now
    this.#wait = options.wait ?? delay
    this.#scan = options.scan ?? (() => scanProc(this.#buffer))
    this.#available =
      platform === 'linux' && (options.scan !== undefined || canReadProc())
  }

  /** Whether this host can produce a ranking at all. */
  get available() {
    return this.#available
  }

  /** Cadence for the client; null when unsupported here. */
  policy() {
    return this.#available ? { scanMs: this.#scanMs } : null
  }

  /**
   * Change the denominator for process CPU percentages. A fractional cgroup
   * quota is valid. Cached percentages are rescaled without a new scan.
   * @param cores Positive effective CPU capacity in cores.
   */
  setCores(cores) {
    if (!Number.isFinite(cores) || cores <= 0) return
    const next = Math.min(4096, Math.max(0.01, cores))
    if (next === this.#cores) return
    if (this.#result) {
      const scale = this.#cores / next
      this.#result = {
        ...this.#result,
        cpu: this.#result.cpu.map(row => ({
          ...row,
          cpuPct: round1(row.cpuPct * scale),
        })),
      }
    }
    this.#cores = next
  }

  /**
   * Latest ranking sliced to a client's row count.
   * @param rows Rows per list, clamped to the panel's range.
   */
  view(rows = DEFAULT_TOP_ROWS) {
    if (!this.#result) return null
    const count = bounded(rows, 1, MAX_TOP_ROWS, DEFAULT_TOP_ROWS)
    return {
      sampledAt: this.#result.sampledAt,
      cpu: this.#result.cpu.slice(0, count),
      memory: this.#result.memory.slice(0, count),
    }
  }

  /**
   * Return a ranking, scanning only when the cached one is older than
   * `scanMs`. Overlapping requests share one measurement.
   * @returns Ranking, or null when unsupported or every scan failed.
   */
  async sample() {
    if (!this.#available) return null
    const now = this.#now()
    if (this.#result && now - this.#result.sampledAt < this.#scanMs) return this.#result
    if (this.#inFlight) return this.#inFlight
    this.#inFlight = this.#measure(now).finally(() => {
      this.#inFlight = null
    })
    return this.#inFlight
  }

  async #measure(now) {
    let baseline = this.#previous
    const stale = !baseline || now - baseline.at > this.#scanMs * STALE_FACTOR
    if (stale) {
      const first = this.#read()
      if (!first) return this.#result
      baseline = { at: this.#now(), rows: first }
      this.#previous = baseline
      await this.#wait(COLD_GAP_MS)
    }

    const current = this.#read()
    if (!current) return this.#result
    const at = this.#now()
    const elapsedSec = Math.max(0.05, at - baseline.at) / 1000
    const ranked = rankProcesses(baseline.rows, current, elapsedSec, this.#cores, this.#topN)
    this.#result = { sampledAt: at, cpu: ranked.cpu, memory: ranked.memory }
    this.#previous = { at, rows: current }
    return this.#result
  }

  #read() {
    try {
      const rows = this.#scan()
      return rows instanceof Map && rows.size > 0 ? rows : null
    } catch {
      return null
    }
  }
}

function cleanName(raw) {
  return raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
}

function bounded(value, low, high, fallback) {
  if (!Number.isFinite(value)) return fallback
  return Math.min(high, Math.max(low, Math.round(value)))
}

function canReadProc() {
  try {
    return readdirSync(PROC).some(entry => /^\d+$/.test(entry))
  } catch {
    return false
  }
}
