/**
 * Integration tests for the host sampler. They read the real machine, so they
 * assert shape and ranges rather than specific values.
 */

import assert from 'node:assert/strict'
import os from 'node:os'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { MetricsSampler } from '../src/host/metrics.js'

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