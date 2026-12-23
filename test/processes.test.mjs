/**
 * Parser, ranking and sampler tests for the Linux-only process ranking.
 * Scans, time and waits are injected, so the suite runs the same way on every
 * CI platform instead of depending on the local /proc.
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  TopProcessSampler,
  parseProcessStat,
  rankProcesses,
} from '../src/host/processes.js'

/**
 * Build a `/proc/<pid>/stat` line with values at the documented offsets.
 * @param values Field overrides.
 */
function statLine(values = {}) {
  const {
    pid = 1,
    name = 'node',
    utime = 0,
    stime = 0,
    starttime = 0,
    rssPages = 0,
  } = values
  const fields = [
    'S',
    1, 1, 1, 0, -1, 0, 0, 0, 0, 0,
    utime, stime, 0, 0, 0, 0, 1, 0,
    starttime, 123456, rssPages,
  ]
  return `${pid} (${name}) ${fields.join(' ')}`
}

function row(pid, overrides = {}) {
  return {
    pid,
    name: 'node',
    ticks: 0,
    starttime: 100,
    rssBytes: 1024,
    ...overrides,
  }
}

test('parses pid, name, CPU ticks, start time and resident bytes', () => {
  const parsed = parseProcessStat(
    statLine({ pid: 4242, name: 'weird ) name', utime: 10, stime: 5, starttime: 9001, rssPages: 100 }),
  )
  assert.deepEqual(parsed, {
    pid: 4242,
    name: 'weird ) name',
    ticks: 15,
    starttime: 9001,
    rssBytes: 100 * 4096,
  })
})

test('rejects malformed stat lines instead of guessing', () => {
  for (const text of [null, undefined, '', 'garbage', '1 (node) S', '1 (node) S 1 1 1 0 -1']) {
    assert.equal(parseProcessStat(text), null)
  }
})

test('CPU percentages are whole-machine shares between two scans', () => {
  const previous = new Map([[1, row(1, { ticks: 100 })]])
  const current = new Map([[1, row(1, { ticks: 200 })]])
  const ranked = rankProcesses(previous, current, 1, 2)
  assert.equal(ranked.cpu.length, 1)
  assert.equal(ranked.cpu[0].cpuPct, 50, '100 ticks over one second on two cores is half the machine')
})

test('a reused PID is left out of the CPU list but kept for memory', () => {
  const previous = new Map([[1, row(1, { ticks: 100, starttime: 1 })]])
  const current = new Map([[1, row(1, { ticks: 500, starttime: 2, rssBytes: 2048 })]])
  const ranked = rankProcesses(previous, current, 1, 1)
  assert.deepEqual(ranked.cpu, [])
  assert.equal(ranked.memory[0].pid, 1)
})

test('lists are sorted worst first, filtered to real usage and capped', () => {
  const previous = new Map([
    [1, row(1, { ticks: 0 })],
    [2, row(2, { ticks: 0 })],
    [3, row(3, { ticks: 0 })],
  ])
  const current = new Map([
    [1, row(1, { ticks: 10, rssBytes: 100 })],
    [2, row(2, { ticks: 40, rssBytes: 900 })],
    [3, row(3, { ticks: 0, rssBytes: 0 })],
  ])
  const ranked = rankProcesses(previous, current, 1, 1, 2)
  assert.deepEqual(ranked.cpu.map(item => item.pid), [2, 1])
  assert.equal(ranked.cpu.length, 2)
  assert.deepEqual(ranked.memory.map(item => item.pid), [2, 1])
  assert.equal(ranked.memory.length, 2, 'the zero-RSS process is not ranked')
})

test('the first request measures a fresh pair and the cache serves the rest', async () => {
  let clock = 0
  const scans = []
  const scan = () => {
    const ticks = scans.length === 0 ? 0 : 50
    scans.push(clock)
    return new Map([[1, row(1, { ticks, rssBytes: 2 * 1024 * 1024 })]])
  }
  const sampler = new TopProcessSampler({
    platform: 'linux',
    scan,
    now: () => clock,
    wait: async ms => { clock += ms },
    scanMs: 2000,
    cores: 1,
  })

  const first = await sampler.sample()
  assert.equal(scans.length, 2, 'a cold start needs two scans to diff')
  assert.equal(first.cpu[0].cpuPct, 100, '50 ticks over the 500 ms gap on one core')
  assert.equal(first.memory[0].rssBytes, 2 * 1024 * 1024)

  clock += 1000
  await sampler.sample()
  assert.equal(scans.length, 2, 'a fresh result is served without touching /proc')

  clock += 2000
  await sampler.sample()
  assert.equal(scans.length, 3, 'an expired result costs one scan against the old baseline')
})

test('overlapping requests share one measurement', async () => {
  let clock = 0
  let scans = 0
  const sampler = new TopProcessSampler({
    platform: 'linux',
    scan: () => {
      scans += 1
      return new Map([[1, row(1, { ticks: scans * 20 })]])
    },
    now: () => clock,
    wait: async ms => { clock += ms },
    scanMs: 2000,
  })

  await Promise.all([sampler.sample(), sampler.sample()])
  assert.equal(scans, 2, 'the cold pair runs once, not once per caller')
})

test('a long idle gap is not averaged into one misleading percentage', async () => {
  let clock = 0
  let scans = 0
  const sampler = new TopProcessSampler({
    platform: 'linux',
    scan: () => {
      scans += 1
      return new Map([[1, row(1, { ticks: scans * 10 })]])
    },
    now: () => clock,
    wait: async ms => { clock += ms },
    scanMs: 2000,
  })

  await sampler.sample()
  assert.equal(scans, 2)
  clock += 60_000
  await sampler.sample()
  assert.equal(scans, 4, 'a baseline older than three intervals is replaced by a fresh pair')
})

test('unsupported platforms expose no policy and never scan', async () => {
  let scans = 0
  const sampler = new TopProcessSampler({
    platform: 'darwin',
    scan: () => { scans += 1; return new Map() },
  })
  assert.equal(sampler.policy(), null)
  assert.equal(await sampler.sample(), null)
  assert.equal(scans, 0)
})

test('a failing scan keeps the last ranking and does not throw', async () => {
  let clock = 0
  let fail = false
  const sampler = new TopProcessSampler({
    platform: 'linux',
    scan: () => {
      if (fail) throw new Error('proc vanished')
      return new Map([[1, row(1, { ticks: clock > 0 ? 30 : 0 })]])
    },
    now: () => clock,
    wait: async ms => { clock += ms },
    scanMs: 2000,
  })

  const first = await sampler.sample()
  assert.ok(first)
  fail = true
  clock += 5000
  const again = await sampler.sample()
  assert.equal(again, first, 'the cached ranking survives an unreadable /proc')
})

test('the cached ranking is sliced to the requested row count', async () => {
  let clock = 0
  const first = new Map()
  const second = new Map()
  for (let pid = 1; pid <= 12; pid += 1) {
    first.set(pid, row(pid, { ticks: 0, rssBytes: pid * 1024 }))
    second.set(pid, row(pid, { ticks: pid, rssBytes: pid * 2048 }))
  }
  let call = 0
  const sampler = new TopProcessSampler({
    platform: 'linux',
    scan: () => (call++ === 0 ? first : second),
    now: () => clock,
    wait: async ms => { clock += ms },
    scanMs: 60_000,
  })

  await sampler.sample()
  assert.equal(sampler.view().memory.length, 5, 'five rows by default')
  assert.equal(sampler.view(10).memory.length, 10, 'ten rows when the client asks')
  assert.equal(sampler.view(1).cpu.length, 1, 'one row when the client asks')
  assert.equal(sampler.view(100).memory.length, 10, 'the sampler never keeps more than ten')
})

test('setCores rescales cached CPU percentages to the effective capacity', async () => {
  let clock = 0
  let scans = 0
  const sampler = new TopProcessSampler({
    platform: 'linux',
    scan: () => {
      const ticks = scans === 0 ? 0 : 50
      scans += 1
      return new Map([[1, row(1, { ticks })]])
    },
    now: () => clock,
    wait: async ms => { clock += ms },
    scanMs: 2000,
    cores: 2,
  })

  const first = await sampler.sample()
  assert.equal(first.cpu[0].cpuPct, 50, 'one core of two')
  sampler.setCores(4)
  assert.equal(sampler.view(5).cpu[0].cpuPct, 25, 'the same process on a four-core capacity')
  sampler.setCores(0)
  assert.equal(sampler.view(5).cpu[0].cpuPct, 25, 'invalid capacities are ignored')
  sampler.setCores(0.5)
  assert.equal(sampler.view(5).cpu[0].cpuPct, 200, 'fractional quotas can make one core exceed 100%')
})
