/**
 * Contract tests for the Host plugin half: route registration, owner-only JSON
 * responses, HEAD handling, and config clamping.
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { apply, inject, name } from '../index.js'

function fakeContext() {
  const routes = []
  const effects = []
  return {
    routes,
    effects,
    ctx: {
      connection: {
        fetch: {
          register(route) {
            routes.push(route)
            return () => {}
          },
        },
      },
      effect(fn, label) {
        effects.push({ label, fn })
        return fn()
      },
    },
  }
}

async function warmRoute(route) {
  await delay(800)
  return route.fetch({ method: 'GET' })
}

test('exports the plugin identity and its connection dependency', () => {
  assert.equal(name, 'host-metrics')
  assert.deepEqual(inject, ['connection'])
})

test('registers the exact metrics route with GET and HEAD', () => {
  const { ctx, routes } = fakeContext()
  apply(ctx)

  assert.equal(routes.length, 1)
  assert.equal(routes[0].path, '/api/host-metrics')
  assert.deepEqual(routes[0].methods, ['GET', 'HEAD'])
  assert.equal(routes[0].requestBody, 'buffered')
  assert.equal(typeof routes[0].fetch, 'function')
})

test('answers 503 until the first sample is ready, then 200 with JSON', async () => {
  const { ctx, routes } = fakeContext()
  apply(ctx, { intervalMs: 100 })

  const cold = await routes[0].fetch({ method: 'GET' })
  assert.equal(cold.status, 503)
  assert.equal(cold.headers.get('cache-control'), 'no-store')
  assert.equal(cold.headers.get('x-content-type-options'), 'nosniff')
  const coldBody = await cold.json()
  assert.equal(coldBody.v, 1)
  assert.equal(coldBody.error, 'metrics are warming up')

  const warm = await warmRoute(routes[0])
  assert.equal(warm.status, 200)
  const payload = await warm.json()
  assert.equal(payload.v, 1)
  assert.equal(payload.intervalMs, 500, 'config interval is clamped to 500 ms')
  assert.ok(payload.memory.totalBytes > 0)
  assert.equal(typeof payload.host.platform, 'string')
})

test('HEAD returns the same status and headers with no body', async () => {
  const { ctx, routes } = fakeContext()
  apply(ctx)

  const cold = await routes[0].fetch({ method: 'HEAD' })
  assert.equal(cold.status, 503)
  assert.equal(await cold.text(), '')
  assert.ok(Number(cold.headers.get('content-length')) > 0)

  await delay(800)
  const warm = await routes[0].fetch({ method: 'HEAD' })
  assert.equal(warm.status, 200)
  assert.equal(await warm.text(), '')
})

test('starts the sampler through a disposable effect', () => {
  const { ctx, effects } = fakeContext()
  apply(ctx)
  assert.equal(effects.length, 1)
  assert.equal(effects[0].label, 'host-metrics: sampler')
  assert.equal(typeof effects[0].fn, 'function')
})
test('ordinary polls carry the ranking policy without scanning', async () => {
  const { ctx, routes } = fakeContext()
  apply(ctx)
  await delay(800)

  const payload = await (await routes[0].fetch({ method: 'GET' })).json()
  if (process.platform === 'linux') {
    assert.equal(payload.top.scanMs, 2000)
    assert.equal(payload.top.cpu, null, 'the fixed tick never ranks processes')
    assert.equal(payload.top.memory, null)
  } else {
    assert.equal(payload.top, null, 'other platforms expose no ranking policy')
  }
})

test('the top parameter returns a ranking on Linux only', async () => {
  const { ctx, routes } = fakeContext()
  apply(ctx, { processScanMs: 60_000 })
  await delay(800)

  const response = await routes[0].fetch({
    method: 'GET',
    url: '/api/host-metrics?top=1',
  })
  assert.equal(response.status, 200)
  const payload = await response.json()
  if (process.platform !== 'linux') {
    assert.equal(payload.top, null)
    return
  }

  assert.ok(payload.top.sampledAt > 0)
  assert.ok(Array.isArray(payload.top.cpu))
  assert.ok(Array.isArray(payload.top.memory))
  assert.ok(payload.top.memory.length > 0, 'the test process has resident memory')
  for (const item of payload.top.memory) {
    assert.ok(Number.isSafeInteger(item.pid) && item.pid > 0)
    assert.equal(typeof item.name, 'string')
    assert.ok(item.rssBytes > 0)
    assert.equal('cmdline' in item, false, 'command lines are never read')
  }
})

test('the ranking cadence is clamped', async () => {
  const { ctx, routes } = fakeContext()
  apply(ctx, { processScanMs: 1 })
  await delay(800)

  const payload = await (await routes[0].fetch({ method: 'GET' })).json()
  if (process.platform === 'linux') {
    assert.equal(payload.top.scanMs, 500)
  } else {
    assert.equal(payload.top, null)
  }
})

test('the ranking honours the requested row count', async () => {
  const { ctx, routes } = fakeContext()
  apply(ctx, { processScanMs: 60_000 })
  await delay(800)

  const get = async query =>
    (await routes[0].fetch({
      method: 'GET',
      url: `/api/host-metrics?top=1${query}`,
    })).json()

  const fallback = await get('')
  if (process.platform !== 'linux' || fallback.top === null) {
    assert.equal(fallback.top, null)
    return
  }
  assert.ok(fallback.top.memory.length <= 5, 'the default stays at five rows')

  const one = await get('&n=1')
  assert.equal(one.top.memory.length, 1, 'the cached ranking is sliced without a rescans')

  const capped = await get('&n=100')
  assert.ok(capped.top.memory.length <= 10, 'the Host caps rows at ten')
})
