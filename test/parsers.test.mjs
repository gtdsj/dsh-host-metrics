/**
 * Unit tests for the /proc, /sys, and os.cpus parsers. These run on any OS
 * because the inputs are fixed strings, not the machine.
 */

import assert from 'node:assert/strict'
import test from 'node:test'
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
} from '../src/host/parsers.js'

test('parseMeminfo reads kB values and derives usage from MemAvailable', () => {
  const text = [
    'MemTotal:       16384000 kB',
    'MemFree:         1000000 kB',
    'MemAvailable:    8000000 kB',
    'Buffers:          100000 kB',
    'Cached:          2000000 kB',
    'SwapTotal:       2000000 kB',
    'SwapFree:        1500000 kB',
    'HugePages_Total:       0',
    '',
  ].join('\n')

  const memory = parseMeminfo(text)
  assert.equal(memory.totalBytes, 16384000 * 1024)
  assert.equal(memory.availableBytes, 8000000 * 1024)
  assert.equal(memory.usedBytes, (16384000 - 8000000) * 1024)
  assert.equal(memory.usedPct, round1(((16384000 - 8000000) / 16384000) * 100))
  assert.equal(memory.swapTotalBytes, 2000000 * 1024)
  assert.equal(memory.swapUsedBytes, 500000 * 1024)
  assert.equal(memory.swapUsedPct, 25)
})

test('parseMeminfo falls back to free+buffers+cached without MemAvailable', () => {
  const memory = parseMeminfo([
    'MemTotal: 1000 kB',
    'MemFree: 100 kB',
    'Buffers: 50 kB',
    'Cached: 150 kB',
    'SwapTotal: 0 kB',
    'SwapFree: 0 kB',
  ].join('\n'))

  assert.equal(memory.availableBytes, 300 * 1024)
  assert.equal(memory.usedBytes, 700 * 1024)
  assert.equal(memory.swapUsedPct, 0)
})

test('parseMeminfo rejects missing or broken totals', () => {
  assert.equal(parseMeminfo(''), null)
  assert.equal(parseMeminfo('MemFree: 100 kB\n'), null)
  assert.equal(parseMeminfo(null), null)
})

test('parseNetDev aggregates non-loopback interfaces and skips bad rows', () => {
  const fields = (rx) => [
    rx, 0, 0, 0, 0, 0, 0, 0,
    rx * 2, 0, 0, 0, 0, 0, 0, 0,
  ].join(' ')
  const text = [
    'Inter-|   Receive                                                |  Transmit',
    ' face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed',
    `    lo: ${fields(999)}`,
    `  eth0: ${fields(100)}`,
    `  wlan0: ${fields(50)}`,
    '  broken: 1 2 3',
    '',
  ].join('\n')

  const network = parseNetDev(text)
  assert.equal(network.rxBytes, 150)
  assert.equal(network.txBytes, 300)
  assert.deepEqual(network.interfaces.map(entry => entry.name), ['eth0', 'wlan0'])
})

test('parseNetDev returns null when only loopback exists', () => {
  const row = `${Array.from({ length: 16 }, () => 0).join(' ')}`
  assert.equal(parseNetDev(`    lo: ${row}\n`), null)
  assert.equal(parseNetDev(''), null)
})

test('parseCpuMax handles quotas, unlimited, and unparsable values', () => {
  assert.equal(parseCpuMax('150000 100000'), 1.5)
  assert.equal(parseCpuMax('100000 100000\n'), 1)
  assert.equal(parseCpuMax('max 100000'), null)
  assert.equal(parseCpuMax(''), null)
  assert.equal(parseCpuMax('oops'), null)
})

test('parseQuotaCores handles cgroup v1 -1 and zero periods', () => {
  assert.equal(parseQuotaCores('200000', '100000'), 2)
  assert.equal(parseQuotaCores('250000', '100000'), 2.5)
  assert.equal(parseQuotaCores('25000', '100000'), 0.25)
  assert.equal(parseQuotaCores('33333', '100000'), 0.333)
  assert.equal(parseQuotaCores('1', '1000000'), 0.000001)
  assert.equal(parseQuotaCores('-1', '100000'), null)
  assert.equal(parseQuotaCores('100000', '0'), null)
})

test('parseCgroupMemoryMax treats max and the v1 sentinel as unlimited', () => {
  assert.equal(parseCgroupMemoryMax('1073741824'), 1073741824)
  assert.equal(parseCgroupMemoryMax('max'), null)
  assert.equal(parseCgroupMemoryMax(String(2 ** 60)), null)
  assert.equal(parseCgroupMemoryMax('0'), null)
})

test('parseThermalTemp converts millidegrees and ignores disengaged sensors', () => {
  assert.equal(parseThermalTemp('45000'), 45)
  assert.equal(parseThermalTemp('0'), null)
  assert.equal(parseThermalTemp('nope'), null)
  assert.equal(parseThermalTemp('250000'), null)
})

test('cpuUsage computes total and per-core deltas', () => {
  const previous = [{ idle: 100, total: 200 }, { idle: 50, total: 100 }]
  const next = [{ idle: 150, total: 300 }, { idle: 50, total: 200 }]

  const usage = cpuUsage(previous, next)
  // Core 0: 150 busy of 100 added... total delta 100, idle delta 50 => 50%.
  // Core 1: 100 busy of 100 added, idle unchanged => 100%.
  assert.equal(usage.usagePct, 75)
  assert.deepEqual(usage.perCore, [50, 100])
})

test('cpuUsage returns null when it cannot compare snapshots', () => {
  assert.equal(cpuUsage(null, []), null)
  assert.equal(cpuUsage([{ idle: 1, total: 2 }], []), null)
  assert.equal(cpuUsage([{ idle: 5, total: 10 }], [{ idle: 5, total: 10 }]), null)
})

test('cpuSnapshot counts iowait as idle and tolerates missing fields', () => {
  const snapshot = cpuSnapshot([
    { times: { user: 10, nice: 0, sys: 5, idle: 80, irq: 0, softirq: 0, steal: 0, iowait: 5 } },
    {},
  ])

  assert.deepEqual(snapshot, [
    { idle: 85, total: 100 },
    { idle: 0, total: 0 },
  ])
})

test('clamp and round1 keep values finite and bounded', () => {
  assert.equal(clamp(120, 0, 100), 100)
  assert.equal(clamp(-5, 0, 100), 0)
  assert.equal(clamp(Number.NaN, 0, 100), 0)
  assert.equal(round1(1.234), 1.2)
})
