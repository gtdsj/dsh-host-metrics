/**
 * Platform fixtures for OS memory and integration tests for the host sampler.
 */

import assert from 'node:assert/strict'
import os from 'node:os'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { MetricsSampler, readOsMemory } from '../src/host/metrics.js'

const GiB = 1024 ** 3
const macMemory = {
  totalmem: () => 24 * GiB,
  freemem: () => Math.round(0.64 * GiB),
}

test('macOS uses available memory while preserving the free page count', () => {
  const available = Math.round(8.03 * GiB)
  const memory = readOsMemory(macMemory, { platform: 'darwin', availableMemory: () => available })
  assert.equal(memory.freeBytes, macMemory.freemem())
  assert.equal(memory.availableBytes, available)
  assert.equal(memory.usedBytes, 24 * GiB - available)
  assert.equal(memory.usedPct, 66.5)
})

test('macOS falls back to free memory when availability is unusable', () => {
  for (const availableMemory of [
    undefined,
    () => { throw new Error('unavailable') },
    () => NaN,
    () => Infinity,
    () => 0,
    () => -1,
    () => macMemory.freemem() - 1,
  ]) {
    const memory = readOsMemory(macMemory, { platform: 'darwin', availableMemory })
    assert.equal(memory.availableBytes, macMemory.freemem())
    assert.equal(memory.usedBytes, macMemory.totalmem() - macMemory.freemem())
  }
})

test('macOS caps available memory at physical memory', () => {
  const memory = readOsMemory(macMemory, { platform: 'darwin', availableMemory: () => 25 * GiB })
  assert.equal(memory.availableBytes, memory.totalBytes)
  assert.equal(memory.usedBytes, 0)
  assert.equal(memory.usedPct, 0)
})

test('Windows and Linux fallback ignore process-specific availability', () => {
  for (const platform of ['win32', 'linux']) {
    const memory = readOsMemory(macMemory, { platform, availableMemory: () => 8 * GiB })
    assert.equal(memory.availableBytes, macMemory.freemem())
    assert.equal(memory.usedPct, 97.3)
  }
})

function sampler(overrides = {}) {
  return new MetricsSampler({
    intervalMs: 500,
    diskPath: process.cwd(),
    includeHostname: false,
    ...overrides,
  })
}

test('samples the machine and publishes a stable payload shape', async () => {
  const metrics = sampler()
  metrics.start()
  try {
    const payload = await metrics.refresh()
    assert.ok(payload, 'first sample resolves')
    assert.equal(payload.v, 1)
    assert.equal(typeof payload.sampledAt, 'number')
    assert.equal(payload.intervalMs, 500)

    assert.equal(payload.host.platform, process.platform)
    assert.equal(payload.host.arch, process.arch)
    assert.ok(payload.host.cores > 0)
    assert.equal(payload.host.nodeVersion, process.versions.node)
    assert.equal('hostname' in payload.host, false)

    assert.ok(payload.memory.totalBytes > 0)
    assert.ok(payload.memory.usedPct >= 0 && payload.memory.usedPct <= 100)
    assert.ok(payload.memory.usedBytes >= 0)
    assert.ok(payload.process.rssBytes > 0)
    assert.equal(payload.process.pid, process.pid)
    assert.ok(payload.uptimeSec >= 0)

    if (payload.disk) {
      assert.ok(payload.disk.totalBytes > 0)
      assert.ok(payload.disk.usedPct >= 0 && payload.disk.usedPct <= 100)
      assert.equal(typeof payload.disk.volume, 'string')
      assert.ok(payload.disk.volume.length > 0)
      if (process.platform === 'win32') {
        assert.match(payload.disk.volume, /^[A-Z]:$|^\\\\/)
      } else {
        assert.ok(payload.disk.volume.startsWith('/'))
      }
    }
    if (payload.cpu.load) {
      assert.equal(payload.cpu.load.length, 3)
      assert.ok(payload.cpu.load.every(value => value >= 0))
    }
  } finally {
    metrics.stop()
  }
})

test('the second tick reports CPU and network deltas', async () => {
  const metrics = sampler()
  metrics.start()
  try {
    await metrics.refresh()
    await delay(700)
    await metrics.refresh()
    const payload = metrics.response()
    assert.ok(payload)
    assert.ok(payload.cpu.usagePct === null || payload.cpu.usagePct >= 0)
    assert.ok(payload.cpu.usagePct === null || payload.cpu.usagePct <= 100)
    assert.ok(Array.isArray(payload.cpu.perCore))
    if (payload.network) {
      assert.ok(payload.network.rxBps === null || payload.network.rxBps >= 0)
      assert.ok(payload.network.txBps === null || payload.network.txBps >= 0)
    }
  } finally {
    metrics.stop()
  }
})

test('response exposes freshness without re-sampling', async () => {
  const metrics = sampler({ intervalMs: 2000 })
  assert.equal(metrics.response(), null)
  metrics.start()
  try {
    await metrics.refresh()
    const first = metrics.response()
    assert.equal(first.stale, false)
    assert.equal(first.intervalMs, 2000)
    assert.equal(typeof first.ageMs, 'number')
  } finally {
    metrics.stop()
  }
})

test('stop keeps the last snapshot and is idempotent', async () => {
  const metrics = sampler()
  metrics.start()
  await metrics.refresh()
  assert.notEqual(metrics.response(), null)
  metrics.stop()
  metrics.stop()
  assert.notEqual(metrics.response(), null)
})

test('a nonexistent disk path degrades to null instead of failing the sample', async () => {
  const metrics = sampler({ diskPath: '/definitely/not/a/real/path/12345' })
  metrics.start()
  try {
    const payload = await metrics.refresh()
    assert.ok(payload)
    assert.equal(payload.disk, null)
    assert.ok(payload.memory.totalBytes > 0)
  } finally {
    metrics.stop()
  }
})

test('hostname is included only when explicitly enabled', async () => {
  const metrics = sampler({ includeHostname: true })
  metrics.start()
  try {
    const payload = await metrics.refresh()
    assert.equal(payload.host.hostname, os.hostname())
  } finally {
    metrics.stop()
  }
})

test('the CPU reading publishes its source and effective capacity', async () => {
  const metrics = sampler()
  metrics.start()
  try {
    const payload = await metrics.refresh()
    assert.ok(payload.cpu.capacityCores > 0)
    assert.ok(payload.cpu.capacityCores <= (payload.host.cores || 1))
    assert.ok(payload.cpu.source === 'host' || payload.cpu.source === 'cgroup')
    assert.ok(Array.isArray(payload.cpu.perCore))
    if (payload.cpu.source === 'host') {
      assert.equal(payload.cpu.capacityCores, payload.host.cores)
    }
  } finally {
    metrics.stop()
  }
})

test('sampler uses cgroup CPU usage and memory when the reader reports a limit', async () => {
  const started = Date.now()
  let calls = 0
  const reader = () => {
    calls += 1
    const usageMicros = (Date.now() - started) * 1000
    return {
      cgroup: {
        cpuQuotaCores: 2,
        cpuCapacityCores: 2,
        memoryLimitBytes: 128 * 1024 ** 2,
        memoryUsedBytes: 64 * 1024 ** 2,
        memoryUsedPct: 50,
        memorySwapLimitBytes: null,
        memorySwapUsedBytes: null,
        source: 'v2',
      },
      cpuUsage: { scope: 'v2:/fake', usageMicros, capacityCores: 2 },
    }
  }
  const metrics = new MetricsSampler({
    intervalMs: 500,
    diskPath: process.cwd(),
    includeHostname: false,
    processScanMs: 2000,
  }, null, reader)
  metrics.start()
  try {
    const first = await metrics.refresh()
    assert.equal(first.memory.source, 'cgroup')
    assert.equal(first.cpu.source, 'cgroup')
    assert.equal(first.cpu.capacityCores, 2)
    assert.equal(first.cpu.usagePct, null, 'the first cgroup CPU sample is a baseline')
    await delay(650)
    const second = await metrics.refresh()
    assert.equal(second.memory.source, 'cgroup')
    assert.equal(second.memory.totalBytes, 128 * 1024 ** 2)
    assert.ok(second.cpu.usagePct > 40 && second.cpu.usagePct < 60, 'one core of a two-core cgroup')
    assert.ok(calls >= 2)
  } finally {
    metrics.stop()
  }
})
