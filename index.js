/**
 * Host half of dsh-host-metrics.
 *
 * Samples the machine running DSH (never a sandbox or a separate process) and
 * exposes the sample on the owner-only exact route `/api/host-metrics`. The
 * client half polls that route. On macOS, GET requests share one local
 * vm_stat process launched directly without a shell.
 */

import { MetricsSampler } from './src/host/metrics.js'

export const name = 'host-metrics'

/** The exact route needs the Host Connection service. */
export const inject = ['connection']

const ROUTE = '/api/host-metrics'

/**
 * Register the sampler and its exact route.
 * @param ctx Host context carrying `connection`.
 * @param config Plain, unvalidated plugin config (see README).
 */
export function apply(ctx, config = {}) {
  const sampler = new MetricsSampler(normalizeConfig(config))

  ctx.effect(() => {
    const stop = sampler.start()
    return () => stop()
  }, 'host-metrics: sampler')

  ctx.connection.fetch.register({
    path: ROUTE,
    methods: ['GET', 'HEAD'],
    requestBody: 'buffered',
    fetch: async (request) => {
      const head = request.method === 'HEAD'
      const payload = head ? sampler.response() : await sampler.clientResponse()
      if (!payload) return jsonResponse({ v: 1, error: 'metrics are warming up' }, 503, head)
      return jsonResponse(payload, 200, head)
    },
  })
}

/**
 * Turn the plugin row's plain config into bounded sampler options.
 * Unknown or invalid fields are ignored rather than rejecting the plugin row.
 * @param config Raw plugin config.
 */
function normalizeConfig(config) {
  const raw = config && typeof config === 'object' ? config : {}
  const interval = Number(raw.intervalMs)
  return {
    intervalMs: Number.isFinite(interval)
      ? Math.min(60_000, Math.max(500, Math.round(interval)))
      : 2_000,
    diskPath: typeof raw.diskPath === 'string' && raw.diskPath.trim() !== ''
      ? raw.diskPath
      : process.cwd(),
    // Off by default: hostnames are identifying and this API is local, not public.
    includeHostname: raw.includeHostname === true,
  }
}

const encoder = new TextEncoder()

/**
 * Build a no-store JSON response. HEAD keeps the byte length but drops the body.
 * @param payload JSON value.
 * @param status HTTP status.
 * @param head Whether the request method is HEAD.
 */
function jsonResponse(payload, status, head) {
  const body = JSON.stringify(payload)
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  }
  if (head) {
    headers['content-length'] = String(encoder.encode(body).byteLength)
    return new Response(null, { status, headers })
  }
  return new Response(body, { status, headers })
}
