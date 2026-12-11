window.__ModuleLoader__.load({
  id: 'dsh-host-metrics',
  factory(require) {
    const React = require('react')
    const { createPortal } = require('react-dom')
    const h = React.createElement

    const SLOT = 'conversation.session.header.utilities'
    const STYLE_ID = 'dsh-host-metrics/style'
    const INTERVAL_FALLBACK = 2000
    const INTERVAL_MIN = 1000
    const INTERVAL_MAX = 60000
    const FETCH_TIMEOUT_MS = 5000
    const BACKOFF_MAX_MS = 15000
    const HISTORY_LIMIT = 30
    /**
     * localStorage key of the display switch. Absent means shown; only the
     * off state is stored so the default needs no first visit to settle.
     */
    const VISIBILITY_KEY = 'dsh.host-metrics.visible'

    const zh = {
      cpu: 'CPU',
      memory: '内存',
      memoryShort: '内存',
      disk: '磁盘',
      network: '网络',
      networkDown: '下行',
      networkUp: '上行',
      load: '负载',
      swap: '交换分区',
      uptime: '运行时长',
      process: 'DSH 进程',
      processor: '处理器',
      container: '容器',
      temperature: '温度',
      cores: '{n} 核',
      detailLoad: '1 分 {one} · 5 分 {five} · 15 分 {fifteen}',
      loadPerCore: '约为 {pct}（{n} 核平均）',
      durationDays: '{days} 天 {hours} 小时',
      durationHours: '{hours} 小时 {minutes} 分',
      durationMinutes: '{minutes} 分',
      processDetail: 'PID {pid} · 常驻 {rss}',
      containerDetail: '{cpu} · 内存 {mem}',
      updatedNow: '刚刚更新',
      updatedAgo: '{seconds} 秒前更新',
      badgeStale: '数据已过期',
      warming: '正在采样…',
      loading: '正在读取主机资源…',
      errorTitle: '无法获取主机指标',
      errorNetwork: '无法连接 DSH Host。',
      errorTimeout: '请求超时。',
      errorHttp: 'Host 返回 HTTP {status}。',
      errorPayload: 'Host 返回了无法识别的数据。',
      retry: '重试',
      pillLabel: '主机资源：CPU {cpu}，内存 {memory}。点击固定。',
      pillLabelWorst: '主机资源：最紧张 {worst}；{rest}。点击固定。',
      joinList: '，',
      pressureLead: '最紧张：',
      freeLeft: '剩余 {free}',
      pillLoading: '主机资源：正在读取。',
      pillError: '主机资源：连接中断。',
      panelLabel: '主机资源',
      sparkCpu: 'CPU 使用率历史',
      sparkMemory: '内存使用率历史',
      hintHover: '点击固定 · Esc 关闭',
      hintPinned: '已固定 · 再次点击关闭',
      notAvailable: '不可用',
      node: 'Node {version} · {platform} {release}',
      missing: '无数据',
      settingTitle: '主机资源显示',
      settingDescription:
        '在会话头部和新会话首页显示 CPU、内存与磁盘胶囊（磁盘偏高时才出现）。关闭后随时可在「设置 → 通用」重新开启。',
    }

    const en = {
      cpu: 'CPU',
      memory: 'Memory',
      memoryShort: 'MEM',
      disk: 'Disk',
      network: 'Network',
      networkDown: 'down',
      networkUp: 'up',
      load: 'Load',
      swap: 'Swap',
      uptime: 'Uptime',
      process: 'DSH process',
      processor: 'Processor',
      container: 'Container',
      temperature: 'Temp',
      cores: '{n} cores',
      detailLoad: '1m {one} · 5m {five} · 15m {fifteen}',
      loadPerCore: 'about {pct} of {n} cores',
      durationDays: '{days}d {hours}h',
      durationHours: '{hours}h {minutes}m',
      durationMinutes: '{minutes}m',
      processDetail: 'PID {pid} · RSS {rss}',
      containerDetail: '{cpu} · {mem} memory',
      updatedNow: 'updated just now',
      updatedAgo: 'updated {seconds}s ago',
      badgeStale: 'stale',
      warming: 'Sampling…',
      loading: 'Reading host metrics…',
      errorTitle: 'Host metrics unavailable',
      errorNetwork: 'Could not reach the DSH Host.',
      errorTimeout: 'The request timed out.',
      errorHttp: 'The Host responded with HTTP {status}.',
      errorPayload: 'The Host returned an unexpected payload.',
      retry: 'Retry',
      pillLabel: 'Host metrics: CPU {cpu}, memory {memory}. Click to pin.',
      pillLabelWorst: 'Host metrics: worst is {worst}; {rest}. Click to pin.',
      joinList: ', ',
      pressureLead: 'Worst: ',
      freeLeft: '{free} free',
      pillLoading: 'Host metrics: loading.',
      pillError: 'Host metrics: connection lost.',
      panelLabel: 'Host metrics',
      sparkCpu: 'CPU usage history',
      sparkMemory: 'Memory usage history',
      hintHover: 'Click to pin · Esc to close',
      hintPinned: 'Pinned · click the pill again to close',
      notAvailable: 'n/a',
      node: 'Node {version} · {platform} {release}',
      missing: 'no data',
      settingTitle: 'Host metrics display',
      settingDescription:
        'Show the CPU, memory and disk pill in the session header and on the new-session home (disk appears only when it runs hot). Re-enable it any time under Settings → General.',
    }

    /* ------------------------------------------------------------------ *
     * Polling store: one fetch loop shared by every mounted trigger.
     * ------------------------------------------------------------------ */

    const store = {
      listeners: new Set(),
      snapshot: { status: 'idle', data: null, error: null, series: [] },
      timer: null,
      controller: null,
      inFlight: false,
      failures: 0,
      interval: INTERVAL_FALLBACK,
      visibilityBound: false,
    }

    class HttpError extends Error {
      constructor(status) {
        super(`HTTP ${status}`)
        this.status = status
      }
    }

    class PayloadError extends Error {
      constructor() {
        super('invalid host metrics payload')
      }
    }

    function notify() {
      for (const listener of [...store.listeners]) {
        try {
          listener()
        } catch (error) {
          console.warn('[host-metrics] listener failed', error)
        }
      }
    }

    function publish(patch) {
      store.snapshot = { ...store.snapshot, ...patch }
      notify()
    }

    function subscribe(listener) {
      store.listeners.add(listener)
      if (store.listeners.size === 1) beginPolling()
      return () => {
        store.listeners.delete(listener)
        if (store.listeners.size === 0) endPolling()
      }
    }

    function beginPolling() {
      bindVisibility()
      schedule(0)
    }

    function endPolling() {
      unbindVisibility()
      if (store.timer) clearTimeout(store.timer)
      store.timer = null
      store.controller?.abort()
    }

    function bindVisibility() {
      if (store.visibilityBound || typeof document === 'undefined') return
      store.visibilityBound = true
      document.addEventListener('visibilitychange', onVisibilityChange)
    }

    function unbindVisibility() {
      if (!store.visibilityBound || typeof document === 'undefined') return
      store.visibilityBound = false
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }

    function onVisibilityChange() {
      if (document.hidden) {
        if (store.timer) clearTimeout(store.timer)
        store.timer = null
        return
      }
      store.failures = 0
      schedule(0)
    }

    function schedule(delay) {
      if (store.listeners.size === 0) return
      if (store.timer) clearTimeout(store.timer)
      store.timer = setTimeout(() => {
        store.timer = null
        void poll()
      }, Math.max(0, delay))
    }

    function refreshNow() {
      store.failures = 0
      if (store.timer) clearTimeout(store.timer)
      store.timer = null
      if (!store.inFlight) schedule(0)
    }

    async function poll() {
      if (store.inFlight || store.listeners.size === 0) return
      store.inFlight = true
      const controller = new AbortController()
      store.controller = controller
      const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
      let delay = store.interval

      try {
        const result = await fetchMetrics(controller.signal)
        if (store.listeners.size === 0) return

        if (result.warming) {
          store.failures = Math.min(store.failures + 1, 6)
          publish({
            status: store.snapshot.data ? 'ok' : 'loading',
            error: store.snapshot.data ? null : { code: 'warming' },
          })
          delay = 700
        } else {
          const data = result.data
          if (Number.isFinite(data.intervalMs) && data.intervalMs >= 500) {
            store.interval = clamp(data.intervalMs, INTERVAL_MIN, INTERVAL_MAX)
          }
          store.failures = 0
          publish({
            status: 'ok',
            data,
            error: null,
            series: appendPoint(store.snapshot.series, data),
          })
          delay = store.interval
        }
      } catch (error) {
        if (store.listeners.size === 0) return
        store.failures = Math.min(store.failures + 1, 5)
        publish({
          status: store.snapshot.data ? 'ok' : 'error',
          error: classifyError(error),
        })
        delay = Math.min(BACKOFF_MAX_MS, store.interval * 2 ** store.failures)
      } finally {
        clearTimeout(timeout)
        if (store.controller === controller) store.controller = null
        store.inFlight = false
        if (store.listeners.size > 0 && !document.hidden) schedule(delay)
      }
    }

    async function fetchMetrics(signal) {
      const url = new URL('api/host-metrics', document.baseURI)
      const response = await fetch(url, {
        cache: 'no-store',
        headers: { accept: 'application/json' },
        signal,
      })
      if (response.status === 503) return { warming: true }
      if (!response.ok) throw new HttpError(response.status)
      let data
      try {
        data = await response.json()
      } catch {
        throw new PayloadError()
      }
      if (!data || data.v !== 1 || !Number.isFinite(data.sampledAt)) throw new PayloadError()
      return { warming: false, data }
    }

    function classifyError(error) {
      if (error?.name === 'AbortError') return { code: 'timeout' }
      if (error instanceof HttpError) return { code: 'http', status: error.status }
      if (error instanceof PayloadError) return { code: 'payload' }
      return { code: 'network' }
    }

    function appendPoint(series, data) {
      const point = {
        at: data.sampledAt,
        cpu: finiteOrNull(data.cpu?.usagePct),
        memory: finiteOrNull(data.memory?.usedPct),
      }
      if (series.length > 0 && series[series.length - 1].at === point.at) return series
      return [...series, point].slice(-HISTORY_LIMIT)
    }

    function useSnapshot(enabled) {
      const [, rerender] = React.useReducer(count => count + 1, 0)
      React.useEffect(() => {
        // A hidden trigger keeps its last snapshot but stops the shared poll
        // loop once it was the only subscriber.
        if (!enabled) return undefined
        return subscribe(() => rerender())
      }, [enabled])
      return store.snapshot
    }

    /* ------------------------------------------------------------------ *
     * Display switch: client-owned because it decides what this browser
     * draws, not what the Host samples. The switch lives in Settings, so
     * turning the pill off can never hide the way back on.
     * ------------------------------------------------------------------ */

    const display = {
      value: readStoredVisible(),
      listeners: new Set(),
    }

    function readStoredVisible() {
      try {
        if (typeof localStorage === 'undefined') return true
        return localStorage.getItem(VISIBILITY_KEY) !== '0'
      } catch {
        return true
      }
    }

    function notifyDisplay() {
      for (const listener of [...display.listeners]) {
        try {
          listener()
        } catch (error) {
          console.warn('[host-metrics] display listener failed', error)
        }
      }
    }

    function setVisible(next) {
      const value = Boolean(next)
      if (value === display.value) return
      display.value = value
      try {
        if (typeof localStorage !== 'undefined') {
          if (value) localStorage.removeItem(VISIBILITY_KEY)
          else localStorage.setItem(VISIBILITY_KEY, '0')
        }
      } catch {
        // A browser that refuses local storage still gets the switch for this tab.
      }
      notifyDisplay()
    }

    function subscribeDisplay(listener) {
      display.listeners.add(listener)
      return () => {
        display.listeners.delete(listener)
      }
    }

    /** Another tab flipped the switch: adopt its value before notifying. */
    function syncStoredVisible() {
      const value = readStoredVisible()
      if (value === display.value) return
      display.value = value
      notifyDisplay()
    }

    function useVisible() {
      const [value, setValue] = React.useState(display.value)
      React.useEffect(() => {
        setValue(display.value)
        const stop = subscribeDisplay(() => setValue(display.value))
        const onStorage = event => {
          if (typeof event?.key === 'string' && event.key !== VISIBILITY_KEY) return
          syncStoredVisible()
        }
        if (typeof window !== 'undefined') window.addEventListener('storage', onStorage)
        return () => {
          stop()
          if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage)
        }
      }, [])
      return value
    }

    /* ------------------------------------------------------------------ *
     * Formatting helpers
     * ------------------------------------------------------------------ */

    function finiteOrNull(value) {
      return Number.isFinite(value) ? value : null
    }

    function clamp(value, low, high) {
      if (!Number.isFinite(value)) return low
      return Math.min(high, Math.max(low, value))
    }

    function clampPct(value) {
      return Number.isFinite(value) ? clamp(value, 0, 100) : 0
    }

    function fmtPct(value, digits = 0) {
      if (!Number.isFinite(value)) return '—'
      return `${clamp(value, 0, 999).toFixed(digits)}%`
    }

    function fmtBytes(bytes, digits = 1) {
      if (!Number.isFinite(bytes) || bytes < 0) return '—'
      if (bytes < 1024) return `${Math.round(bytes)} B`
      const units = ['KB', 'MB', 'GB', 'TB', 'PB']
      let value = bytes / 1024
      let unit = 0
      while (value >= 1024 && unit < units.length - 1) {
        value /= 1024
        unit += 1
      }
      const rounded = value >= 100 ? Math.round(value) : Number(value.toFixed(digits))
      return `${rounded} ${units[unit]}`
    }

    function fmtRate(bytesPerSecond) {
      return Number.isFinite(bytesPerSecond) ? `${fmtBytes(bytesPerSecond)}/s` : '—'
    }

    function fmtLoad(value) {
      return Number.isFinite(value) ? value.toFixed(2) : '—'
    }

    function ageSeconds(data) {
      return Math.max(0, Math.round((Date.now() - data.sampledAt) / 1000))
    }

    function isStale(data) {
      const interval = Number.isFinite(data.intervalMs)
        ? data.intervalMs
        : INTERVAL_FALLBACK
      return Date.now() - data.sampledAt > interval * 3
    }

    function fmtDuration(seconds, t) {
      if (!Number.isFinite(seconds) || seconds < 0) return '—'
      const total = Math.floor(seconds)
      const days = Math.floor(total / 86400)
      const hours = Math.floor((total % 86400) / 3600)
      const minutes = Math.floor((total % 3600) / 60)
      if (days > 0) return t('durationDays', { days, hours })
      if (hours > 0) return t('durationHours', { hours, minutes })
      return t('durationMinutes', { minutes })
    }

    function interpolate(template, params) {
      if (!params) return template
      return template.replace(/\{(\w+)\}/g, (match, key) =>
        params[key] === undefined ? match : String(params[key]),
      )
    }

    function fallbackLocale() {
      try {
        const languages = navigator.languages?.length ? navigator.languages : [navigator.language]
        return String(languages?.[0] ?? 'en').toLowerCase().startsWith('zh') ? zh : en
      } catch {
        return en
      }
    }

    function makeTranslate(hostT) {
      const dictionary = fallbackLocale()
      return (key, params) => {
        if (typeof hostT === 'function') {
          try {
            const value = hostT(key, params)
            if (typeof value === 'string' && value !== '' && value !== key) return value
          } catch {
            // Fall through to the bundled dictionary.
          }
        }
        return interpolate(dictionary[key] ?? en[key] ?? key, params)
      }
    }

    function toneFor(pct) {
      if (!Number.isFinite(pct)) return 'idle'
      if (pct >= 90) return 'danger'
      if (pct >= 75) return 'warn'
      return 'ok'
    }

    /**
     * The three pressure metrics, in the order the panel shows them. `key`
     * identifies a metric; `labelKey` names it in the dictionary.
     */
    function metricSnapshot(cpuPct, memoryPct, diskPct) {
      return [
        { key: 'cpu', labelKey: 'cpu', pct: cpuPct },
        { key: 'memory', labelKey: 'memory', pct: memoryPct },
        { key: 'disk', labelKey: 'disk', pct: diskPct },
      ]
    }

    const TONE_RANK = { idle: -1, ok: 0, warn: 1, danger: 2 }

    /**
     * The metric that should speak first: highest severity band wins, and
     * inside one band the higher percentage wins. A metric without a value
     * never becomes the worst one.
     */
    function worstMetric(metrics) {
      let worst = null
      for (const metric of metrics) {
        if (!Number.isFinite(metric.pct)) continue
        if (worst === null) {
          worst = metric
          continue
        }
        const rank = TONE_RANK[toneFor(metric.pct)]
        const worstRank = TONE_RANK[toneFor(worst.pct)]
        if (rank > worstRank || (rank === worstRank && metric.pct > worst.pct)) {
          worst = metric
        }
      }
      return worst
    }

    function combinedTone(cpuPct, memoryPct, diskPct, stale) {
      const tones = [toneFor(cpuPct), toneFor(memoryPct), toneFor(diskPct)]
      if (tones.includes('danger')) return 'danger'
      if (tones.includes('warn')) return 'warn'
      if (stale) return 'warn'
      return tones.includes('ok') ? 'ok' : 'idle'
    }

    function errorText(t, error) {
      switch (error?.code) {
        case 'timeout':
          return t('errorTimeout')
        case 'http':
          return t('errorHttp', { status: error.status })
        case 'payload':
          return t('errorPayload')
        case 'warming':
          return t('warming')
        default:
          return t('errorNetwork')
      }
    }

    function sparkPoints(values) {
      const points = values.filter(Number.isFinite)
      if (points.length === 0) return null
      const plotted = points.length === 1 ? [points[0], points[0]] : points
      return plotted
        .map((value, index) => {
          const x = (index / (plotted.length - 1)) * 100
          const y = 23 - (clamp(value, 0, 100) / 100) * 21
          return `${x.toFixed(2)},${y.toFixed(2)}`
        })
        .join(' ')
    }

    /* ------------------------------------------------------------------ *
     * Presentational components
     * ------------------------------------------------------------------ */

    function Sparkline({ values, label, tone }) {
      return h(
        'svg',
        {
          className: `dsh-hm-spark dsh-hm-spark-${tone}`,
          viewBox: '0 0 100 24',
          preserveAspectRatio: 'none',
          role: 'img',
          'aria-label': label,
        },
        h('line', {
          x1: 0,
          y1: 23.5,
          x2: 100,
          y2: 23.5,
          className: 'dsh-hm-spark-axis',
        }),
        sparkPoints(values)
          ? h('polyline', {
              points: sparkPoints(values),
              className: 'dsh-hm-spark-line',
              fill: 'none',
              vectorEffect: 'non-scaling-stroke',
            })
          : null,
      )
    }

    function Meter({ pct, tone }) {
      return h(
        'div',
        { className: `dsh-hm-bar dsh-hm-tone-${tone}` },
        h('div', {
          className: 'dsh-hm-fill',
          style: { width: `${clampPct(pct)}%` },
        }),
      )
    }

    function Detail({ label, value, title }) {
      return h(
        'div',
        { className: 'dsh-hm-detail' },
        h('span', { className: 'dsh-hm-label' }, label),
        h('span', { className: 'dsh-hm-value', title: title ?? value }, value),
      )
    }

    function PanelHeader({ t, data, error, stale }) {
      const host = data?.host?.hostname || data?.host?.platform || 'host'
      const seconds = data ? ageSeconds(data) : 0
      const updated = !data
        ? t('loading')
        : seconds < 2
          ? t('updatedNow')
          : t('updatedAgo', { seconds })
      return h(
        'div',
        { className: 'dsh-hm-head' },
        h(
          'div',
          { className: 'dsh-hm-head-main' },
          h('div', { className: 'dsh-hm-title' }, t('panelLabel')),
          h('div', { className: 'dsh-hm-sub' }, `${host} · ${updated}`),
        ),
        stale
          ? h('span', { className: 'dsh-hm-badge' }, t('badgeStale'))
          : error && error.code === 'warming'
            ? h('span', { className: 'dsh-hm-badge dsh-hm-badge-muted' }, t('warming'))
            : null,
      )
    }

    function ErrorBanner({ t, error, onRetry }) {
      return h(
        'div',
        { className: 'dsh-hm-banner', role: 'status' },
        h('span', { className: 'dsh-hm-banner-text' }, errorText(t, error)),
        h(
          'button',
          { type: 'button', className: 'dsh-hm-retry', onClick: onRetry },
          t('retry'),
        ),
      )
    }

    function LoadingPanel({ t }) {
      return h(
        'div',
        null,
        h(
          'div',
          { className: 'dsh-hm-head' },
          h(
            'div',
            { className: 'dsh-hm-head-main' },
            h('div', { className: 'dsh-hm-title' }, t('panelLabel')),
            h('div', { className: 'dsh-hm-sub' }, t('loading')),
          ),
        ),
        h(
          'div',
          { className: 'dsh-hm-skeleton-group', 'aria-hidden': 'true' },
          h('div', { className: 'dsh-hm-skeleton' }),
          h('div', { className: 'dsh-hm-skeleton dsh-hm-skeleton-short' }),
          h('div', { className: 'dsh-hm-skeleton' }),
          h('div', { className: 'dsh-hm-skeleton dsh-hm-skeleton-tiny' }),
        ),
      )
    }

    function EmptyErrorPanel({ t, error, onRetry }) {
      return h(
        'div',
        null,
        h(
          'div',
          { className: 'dsh-hm-head' },
          h(
            'div',
            { className: 'dsh-hm-head-main' },
            h('div', { className: 'dsh-hm-title' }, t('errorTitle')),
            h('div', { className: 'dsh-hm-sub' }, errorText(t, error)),
          ),
        ),
        h(
          'button',
          { type: 'button', className: 'dsh-hm-retry dsh-hm-retry-block', onClick: onRetry },
          t('retry'),
        ),
      )
    }

    function PanelBody({ t, snapshot, pinned, onRetry }) {
      const { data, error, series, status } = snapshot
      if (!data) {
        if (status === 'error') return h(EmptyErrorPanel, { t, error, onRetry })
        return h(LoadingPanel, { t })
      }

      const stale =
        Boolean(error) || Boolean(data.stale) || status === 'error' || isStale(data)
      const cpu = data.cpu ?? {}
      const memory = data.memory
      const disk = data.disk
      const network = data.network
      const cgroup = data.cgroup
      const thermal = data.thermal
      const processInfo = data.process
      const cores = data.host?.cores ?? data.host?.availableParallelism ?? null
      const cpuTone = toneFor(cpu.usagePct)
      const memoryTone = toneFor(memory?.usedPct)
      const loadTone = toneFor(cpu.loadPct)
      const containerMemory = cgroup?.memoryLimitBytes
        ? cgroup.memoryUsedBytes !== null && cgroup.memoryUsedBytes !== undefined
          ? `${fmtBytes(cgroup.memoryUsedBytes)} / ${fmtBytes(cgroup.memoryLimitBytes)}`
          : fmtBytes(cgroup.memoryLimitBytes)
        : null
      // Only a warning or danger metric earns the pressure line; a stale
      // snapshot is a freshness problem, not a capacity one.
      const worst = worstMetric(
        metricSnapshot(
          finiteOrNull(cpu.usagePct),
          finiteOrNull(memory?.usedPct),
          finiteOrNull(disk?.usedPct),
        ),
      )
      const worstTone = worst ? toneFor(worst.pct) : 'idle'
      const pressure =
        worst && (worstTone === 'warn' || worstTone === 'danger') ? worst : null

      return h(
        React.Fragment,
        null,
        h(PanelHeader, { t, data, error, stale }),
        error && error.code !== 'warming'
          ? h(ErrorBanner, { t, error, onRetry })
          : null,
        pressure
          ? h(
              'div',
              { className: `dsh-hm-pressure dsh-hm-tone-${worstTone}` },
              h('span', { className: 'dsh-hm-pressure-key' }, t('pressureLead')),
              h(
                'span',
                { className: 'dsh-hm-pressure-value' },
                `${t(pressure.labelKey)} ${fmtPct(pressure.pct)}`,
                pressure.key === 'disk' && disk
                  ? ` · ${t('freeLeft', { free: fmtBytes(disk.freeBytes) })}`
                  : '',
              ),
            )
          : null,
        h(
          'div',
          { className: 'dsh-hm-hero' },
          h(
            'div',
            null,
            h('div', { className: 'dsh-hm-label' }, t('cpu')),
            h('div', { className: 'dsh-hm-hero-value' }, fmtPct(cpu.usagePct, 1)),
          ),
          h(
            'div',
            { className: 'dsh-hm-hero-meta' },
            cores ? h('div', null, t('cores', { n: cores })) : null,
            Array.isArray(cpu.load)
              ? h('div', null, `${t('load')} ${fmtLoad(cpu.load[0])}`)
              : null,
          ),
        ),
        h(Sparkline, {
          values: series.map(point => point.cpu),
          label: t('sparkCpu'),
          tone: cpuTone,
        }),

        h(
          'div',
          { className: 'dsh-hm-section' },
          h(
            'div',
            { className: 'dsh-hm-line' },
            h('span', { className: 'dsh-hm-label' }, t('memory')),
            h(
              'span',
              { className: 'dsh-hm-value' },
              memory
                ? `${fmtBytes(memory.usedBytes)} / ${fmtBytes(memory.totalBytes)} · ${fmtPct(memory.usedPct)}`
                : t('missing'),
            ),
          ),
          h(Meter, { pct: memory?.usedPct, tone: memoryTone }),
          memory
            ? h(Sparkline, {
                values: series.map(point => point.memory),
                label: t('sparkMemory'),
                tone: memoryTone,
              })
            : null,
          memory && memory.swapTotalBytes > 0
            ? h(
                'div',
                { className: 'dsh-hm-subsection' },
                h(
                  'div',
                  { className: 'dsh-hm-line' },
                  h('span', { className: 'dsh-hm-label' }, t('swap')),
                  h(
                    'span',
                    { className: 'dsh-hm-value' },
                    `${fmtBytes(memory.swapUsedBytes)} / ${fmtBytes(memory.swapTotalBytes)} · ${fmtPct(memory.swapUsedPct)}`,
                  ),
                ),
                h(Meter, { pct: memory.swapUsedPct, tone: toneFor(memory.swapUsedPct) }),
              )
            : null,
        ),

        h(
          'div',
          { className: 'dsh-hm-section' },
          h(
            'div',
            { className: 'dsh-hm-line' },
            h('span', { className: 'dsh-hm-label' }, t('disk')),
            h(
              'span',
              { className: 'dsh-hm-value' },
              disk
                ? `${fmtBytes(disk.usedBytes)} / ${fmtBytes(disk.totalBytes)} · ${fmtPct(disk.usedPct)}`
                : t('notAvailable'),
            ),
          ),
          disk ? h(Meter, { pct: disk.usedPct, tone: toneFor(disk.usedPct) }) : null,
        ),

        h(
          'div',
          { className: 'dsh-hm-section' },
          h('div', { className: 'dsh-hm-label' }, t('network')),
          h(
            'div',
            { className: 'dsh-hm-net' },
            h(
              'div',
              { className: 'dsh-hm-net-cell' },
              h('span', { className: 'dsh-hm-net-arrow', 'aria-hidden': 'true' }, '↓'),
              h('span', { className: 'dsh-hm-net-value' }, fmtRate(network?.rxBps)),
              h('span', { className: 'dsh-hm-net-label' }, t('networkDown')),
            ),
            h(
              'div',
              { className: 'dsh-hm-net-cell' },
              h('span', { className: 'dsh-hm-net-arrow', 'aria-hidden': 'true' }, '↑'),
              h('span', { className: 'dsh-hm-net-value' }, fmtRate(network?.txBps)),
              h('span', { className: 'dsh-hm-net-label' }, t('networkUp')),
            ),
          ),
        ),

        h(
          'div',
          { className: 'dsh-hm-section' },
          h(
            'div',
            { className: 'dsh-hm-detail' },
            h('span', { className: 'dsh-hm-label' }, t('load')),
            h(
              'span',
              { className: 'dsh-hm-value' },
              Array.isArray(cpu.load)
                ? t('detailLoad', {
                    one: fmtLoad(cpu.load[0]),
                    five: fmtLoad(cpu.load[1]),
                    fifteen: fmtLoad(cpu.load[2]),
                  })
                : t('notAvailable'),
            ),
          ),
          Number.isFinite(cpu.loadPct) && cores
            ? h(
                'div',
                { className: 'dsh-hm-hint' },
                h(
                  'span',
                  { className: `dsh-hm-tone-text dsh-hm-tone-${loadTone}` },
                  t('loadPerCore', { pct: fmtPct(cpu.loadPct), n: cores }),
                ),
              )
            : null,
          h(
            'div',
            { className: 'dsh-hm-details' },
            h(Detail, { label: t('uptime'), value: fmtDuration(data.uptimeSec, t) }),
            processInfo
              ? h(Detail, {
                  label: t('process'),
                  value: t('processDetail', {
                    pid: processInfo.pid,
                    rss: fmtBytes(processInfo.rssBytes),
                  }),
                })
              : null,
            data.host?.cpuModel
              ? h(Detail, {
                  label: t('processor'),
                  value: `${data.host.cpuModel}${data.host.arch ? ` · ${data.host.arch}` : ''}`,
                })
              : null,
            thermal
              ? h(Detail, {
                  label: t('temperature'),
                  value: `${thermal.celsius.toFixed(1)} °C`,
                  title: thermal.zone,
                })
              : null,
            cgroup && (cgroup.cpuQuotaCores || cgroup.memoryLimitBytes)
              ? h(Detail, {
                  label: t('container'),
                  value: t('containerDetail', {
                    cpu: cgroup.cpuQuotaCores
                      ? t('cores', { n: cgroup.cpuQuotaCores })
                      : t('notAvailable'),
                    mem: containerMemory ?? t('notAvailable'),
                  }),
                })
              : null,
          ),
        ),

        h(
          'div',
          { className: 'dsh-hm-foot' },
          h(
            'span',
            null,
            data.host
              ? t('node', {
                  version: data.host.nodeVersion,
                  platform: data.host.platform,
                  release: data.host.release,
                })
              : '',
          ),
          h('span', { className: 'dsh-hm-foot-hint' }, pinned ? t('hintPinned') : t('hintHover')),
        ),
      )
    }

    /* ------------------------------------------------------------------ *
     * Trigger and hover card
     * ------------------------------------------------------------------ */

    function HostMetrics(props) {
      const t = makeTranslate(props?.t)
      const visible = useVisible()
      const snapshot = useSnapshot(visible)
      const { data, error, status } = snapshot

      const [open, setOpen] = React.useState(false)
      const [pinned, setPinned] = React.useState(false)
      const [position, setPosition] = React.useState(null)
      const rootRef = React.useRef(null)
      const pillRef = React.useRef(null)
      const panelRef = React.useRef(null)
      const hoverOpen = React.useRef(null)
      const hoverClose = React.useRef(null)

      const close = React.useCallback(() => {
        if (hoverOpen.current) clearTimeout(hoverOpen.current)
        if (hoverClose.current) clearTimeout(hoverClose.current)
        hoverOpen.current = null
        hoverClose.current = null
        setOpen(false)
        setPinned(false)
        if (panelRef.current?.contains(document.activeElement)) pillRef.current?.focus()
      }, [])

      const cancelClose = React.useCallback(() => {
        if (hoverClose.current) clearTimeout(hoverClose.current)
        hoverClose.current = null
      }, [])

      const openHover = React.useCallback(() => {
        if (open) {
          cancelClose()
          return
        }
        if (hoverClose.current) clearTimeout(hoverClose.current)
        hoverClose.current = null
        if (hoverOpen.current) clearTimeout(hoverOpen.current)
        hoverOpen.current = setTimeout(() => {
          hoverOpen.current = null
          setOpen(true)
          setPinned(false)
        }, 120)
      }, [open, cancelClose])

      const closeHover = React.useCallback(() => {
        if (hoverOpen.current) clearTimeout(hoverOpen.current)
        hoverOpen.current = null
        if (pinned) return
        if (hoverClose.current) clearTimeout(hoverClose.current)
        hoverClose.current = setTimeout(() => {
          hoverClose.current = null
          setOpen(false)
        }, 180)
      }, [pinned])

      const onPointerEnter = React.useCallback(
        event => {
          if (event.pointerType === 'touch') return
          openHover()
        },
        [openHover],
      )

      const onPointerLeave = React.useCallback(
        event => {
          if (event.pointerType === 'touch') return
          closeHover()
        },
        [closeHover],
      )

      const onClick = React.useCallback(
        event => {
          if (open) {
            if (!pinned) {
              setPinned(true)
              return
            }
            close()
            return
          }
          setOpen(true)
          setPinned(true)
          if (event.detail === 0) {
            requestAnimationFrame(() => panelRef.current?.focus())
          }
        },
        [open, pinned, close],
      )

      React.useEffect(() => {
        if (!open) return
        const onPointerDown = event => {
          const target = event.target
          if (rootRef.current?.contains(target) || panelRef.current?.contains(target)) return
          close()
        }
        const onKeyDown = event => {
          if (event.key !== 'Escape' || event.defaultPrevented) return
          event.preventDefault()
          close()
        }
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [open, close])

      React.useLayoutEffect(() => {
        if (!open || typeof window === 'undefined') {
          setPosition(null)
          return
        }
        let frame = 0
        const place = () => {
          const pill = pillRef.current
          if (!pill) return
          const rect = pill.getBoundingClientRect()
          const margin = 8
          const width = Math.min(340, window.innerWidth - margin * 2)
          let left = clamp(rect.right - width, margin, window.innerWidth - width - margin)
          let top = rect.bottom + margin
          let maxHeight = window.innerHeight - top - margin
          const panelHeight = panelRef.current?.getBoundingClientRect().height ?? 0
          if (
            panelHeight > 0 &&
            top + panelHeight > window.innerHeight - margin &&
            rect.top - margin > maxHeight
          ) {
            top = rect.top - margin - panelHeight
            maxHeight = rect.top - margin * 2
          }
          const next = {
            left: Math.round(left),
            top: Math.round(top),
            maxHeight: Math.max(120, Math.round(maxHeight)),
          }
          setPosition(current =>
            current &&
            current.left === next.left &&
            current.top === next.top &&
            current.maxHeight === next.maxHeight
              ? current
              : next,
          )
        }
        place()
        frame = requestAnimationFrame(place)
        const observer =
          typeof ResizeObserver === 'undefined'
            ? null
            : new ResizeObserver(() => place())
        if (observer && panelRef.current) observer.observe(panelRef.current)
        window.addEventListener('resize', place)
        window.addEventListener('scroll', place, true)
        return () => {
          cancelAnimationFrame(frame)
          observer?.disconnect()
          window.removeEventListener('resize', place)
          window.removeEventListener('scroll', place, true)
        }
      }, [open])

      React.useEffect(() => {
        return () => {
          if (hoverOpen.current) clearTimeout(hoverOpen.current)
          if (hoverClose.current) clearTimeout(hoverClose.current)
        }
      }, [])

      // Every hook above runs unconditionally; the hidden state only drops the
      // trigger and its open panel.
      if (!visible) return null

      const cpuPct = finiteOrNull(data?.cpu?.usagePct)
      const memoryPct = finiteOrNull(data?.memory?.usedPct)
      const diskPct = finiteOrNull(data?.disk?.usedPct)
      const stale =
        Boolean(error) || Boolean(data?.stale) || status === 'error' || (data && isStale(data))
      const tone = !data && status === 'error'
        ? 'danger'
        : combinedTone(cpuPct, memoryPct, diskPct, Boolean(stale && data))
      const metrics = metricSnapshot(cpuPct, memoryPct, diskPct)
      const worst = data ? worstMetric(metrics) : null
      const worstTone = worst ? toneFor(worst.pct) : 'idle'
      const diskTone = toneFor(diskPct)
      // Disk has no permanent seat in the pill; it only appears when it is
      // itself an offender, so a hot filesystem cannot hide behind a green dot.
      const showDisk = diskTone === 'warn' || diskTone === 'danger'
      const worstText = worst ? `${t(worst.labelKey)} ${fmtPct(worst.pct)}` : ''
      const restText = metrics
        .filter(metric => metric !== worst && Number.isFinite(metric.pct))
        .map(metric => `${t(metric.labelKey)} ${fmtPct(metric.pct)}`)
        .join(t('joinList'))
      const label = data
        ? worst && (worstTone === 'warn' || worstTone === 'danger') && restText !== ''
          ? t('pillLabelWorst', { worst: worstText, rest: restText })
          : t('pillLabel', { cpu: fmtPct(cpuPct), memory: fmtPct(memoryPct) })
        : status === 'error'
          ? t('pillError')
          : t('pillLoading')

      const panel =
        open && typeof document !== 'undefined'
          ? createPortal(
              h(
                'div',
                {
                  ref: panelRef,
                  className: 'dsh-hm-panel',
                  role: 'dialog',
                  'aria-label': t('panelLabel'),
                  'aria-modal': 'false',
                  tabIndex: -1,
                  style: position
                    ? {
                        left: `${position.left}px`,
                        top: `${position.top}px`,
                        maxHeight: `${position.maxHeight}px`,
                      }
                    : { left: '-9999px', top: '0px', visibility: 'hidden' },
                  onPointerEnter: cancelClose,
                  onPointerLeave: onPointerLeave,
                },
                h(PanelBody, { t, snapshot, pinned, onRetry: refreshNow }),
              ),
              document.body,
            )
          : null

      return h(
        'span',
        {
          ref: rootRef,
          className: 'dsh-hm-root',
          onPointerEnter,
          onPointerLeave,
        },
        h(
          'button',
          {
            ref: pillRef,
            type: 'button',
            className: 'dsh-hm-pill',
            'data-tone': tone,
            'data-open': open ? 'true' : 'false',
            'aria-expanded': open,
            'aria-haspopup': 'dialog',
            'aria-label': label,
            onClick,
          },
          h('span', { className: `dsh-hm-dot dsh-hm-tone-${tone}`, 'aria-hidden': 'true' }),
          h(
            'span',
            { className: 'dsh-hm-pair' },
            h('span', { className: 'dsh-hm-key' }, t('cpu')),
            h(
              'span',
              { className: `dsh-hm-value dsh-hm-tone-text dsh-hm-tone-${toneFor(cpuPct)}` },
              fmtPct(cpuPct),
            ),
          ),
          h('span', { className: 'dsh-hm-sep', 'aria-hidden': 'true' }),
          h(
            'span',
            { className: 'dsh-hm-pair' },
            h('span', { className: 'dsh-hm-key' }, t('memoryShort')),
            h(
              'span',
              { className: `dsh-hm-value dsh-hm-tone-text dsh-hm-tone-${toneFor(memoryPct)}` },
              fmtPct(memoryPct),
            ),
          ),
          showDisk
            ? h(
                React.Fragment,
                null,
                h('span', { className: 'dsh-hm-sep', 'aria-hidden': 'true' }),
                h(
                  'span',
                  { className: 'dsh-hm-pair' },
                  h('span', { className: 'dsh-hm-key' }, t('disk')),
                  h(
                    'span',
                    { className: `dsh-hm-value dsh-hm-tone-text dsh-hm-tone-${diskTone}` },
                    fmtPct(diskPct),
                  ),
                ),
              )
            : null,
        ),
        panel,
      )
    }

    /* ------------------------------------------------------------------ *
     * Empty-state seat and settings switch
     * ------------------------------------------------------------------ */

    /**
     * The same pill, seated over the blank home of a standalone Conversation.
     * The frame layer stays layout-neutral, so the seat is absolutely
     * positioned against the Conversation root the host keeps positioned.
     */
    function HeroMetricsSeat(props) {
      const visible = useVisible()
      if (!visible) return null
      return h(
        'div',
        { className: 'dsh-hm-hero-seat' },
        h(HostMetrics, { t: props?.t }),
      )
    }

    /**
     * Wrap the Conversation scroll body. The seat only exists on the blank
     * home; `children` renders exactly once and keeps its layout role.
     */
    function HeroFrameLayer(props) {
      return h(
        'div',
        { className: 'dsh-hm-hero-layer' },
        props?.children,
        props?.hero === true ? h(HeroMetricsSeat, { t: props?.t }) : null,
      )
    }

    /**
     * The display switch under Settings → General. This row is the way back
     * on after the pill is hidden, so it must live outside the pill itself.
     */
    function VisibilitySwitch(props) {
      const t = makeTranslate(props?.t)
      const visible = useVisible()
      const label = t('settingTitle')
      return h(
        'div',
        { className: 'dsh-hm-setting' },
        h(
          'div',
          { className: 'dsh-hm-setting-text' },
          h('div', { className: 'dsh-hm-setting-title' }, label),
          h('div', { className: 'dsh-hm-setting-desc' }, t('settingDescription')),
        ),
        h(
          'button',
          {
            type: 'button',
            role: 'switch',
            className: 'dsh-hm-switch',
            'aria-checked': visible ? 'true' : 'false',
            'aria-label': label,
            onClick: () => setVisible(!visible),
          },
          h('span', { className: 'dsh-hm-switch-knob', 'aria-hidden': 'true' }),
        ),
      )
    }

    /* ------------------------------------------------------------------ *
     * Styles
     * ------------------------------------------------------------------ */

    const css = `
.dsh-hm-root{display:inline-flex;align-items:center;height:100%}
.dsh-hm-pill{box-sizing:border-box;display:inline-flex;align-items:center;gap:7px;height:26px;margin:0;padding:0 9px;border:.5px solid var(--dsw-alias-border-l1,currentColor);border-radius:999px;background:transparent;color:inherit;font:inherit;font-size:11.5px;line-height:1;white-space:nowrap;cursor:pointer;appearance:none;-webkit-appearance:none;transition:background-color .12s ease,border-color .12s ease}
@media (hover:hover){.dsh-hm-pill:hover{background:var(--dsw-alias-interactive-bg-hover,color-mix(in srgb,currentColor 8%,transparent))}}
.dsh-hm-pill[data-open="true"]{background:var(--dsw-alias-interactive-bg-hover,color-mix(in srgb,currentColor 8%,transparent))}
.dsh-hm-pill:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,currentColor);outline-offset:2px}
.dsh-hm-dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-idle-primary,currentColor)}
.dsh-hm-dot.dsh-hm-tone-ok{background:var(--dsw-alias-state-success-primary,currentColor)}
.dsh-hm-dot.dsh-hm-tone-warn{background:var(--dsw-alias-state-warn-primary,currentColor)}
.dsh-hm-dot.dsh-hm-tone-danger{background:var(--dsw-alias-state-error-primary,currentColor)}
.dsh-hm-pair{display:inline-flex;align-items:baseline;gap:4px;font-variant-numeric:tabular-nums}
.dsh-hm-key{font-size:10px;line-height:1;letter-spacing:.03em;opacity:.58}
.dsh-hm-sep{flex:none;width:1px;height:10px;background:var(--dsw-alias-border-l1,currentColor);opacity:.7}
.dsh-hm-pill .dsh-hm-value{font-size:11.5px;font-weight:550;line-height:1;font-variant-numeric:tabular-nums}
.dsh-hm-panel{position:fixed;z-index:1000;box-sizing:border-box;width:340px;padding:12px;overflow-y:auto;overscroll-behavior:contain;border:.5px solid var(--dsw-alias-border-l1,currentColor);border-radius:var(--dsw-radius-lg,12px);background:var(--dsw-specific-menu,Canvas);color:var(--dsw-alias-label-primary,CanvasText);box-shadow:var(--dsw-elevation-prominent,0 12px 32px rgba(0,0,0,.18));backdrop-filter:var(--dsw-menu-backdrop-filter);font-family:inherit;font-size:12px;line-height:1.45;animation:dsh-hm-in .12s ease-out}
.dsh-hm-panel *{box-sizing:border-box}
.dsh-hm-panel:focus{outline:none}
@keyframes dsh-hm-in{from{opacity:0;transform:translateY(-3px)}to{opacity:1;transform:none}}
.dsh-hm-head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px}
.dsh-hm-head-main{min-width:0}
.dsh-hm-title{font-size:12.5px;font-weight:600;letter-spacing:.01em}
.dsh-hm-sub{margin-top:2px;font-size:10.5px;opacity:.56;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-hm-pressure{display:flex;align-items:baseline;gap:5px;margin-top:8px;padding:5px 8px;border-radius:var(--dsw-radius-sm,6px);background:color-mix(in srgb,currentColor 6%,transparent);font-size:10.5px;line-height:1.5;font-variant-numeric:tabular-nums}
.dsh-hm-pressure-key{flex:none;opacity:.6}
.dsh-hm-pressure-value{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:550}
.dsh-hm-pressure.dsh-hm-tone-warn .dsh-hm-pressure-value{color:var(--dsw-alias-state-warn-secondary,var(--dsw-alias-state-warn-primary,#d29922))}
.dsh-hm-pressure.dsh-hm-tone-danger .dsh-hm-pressure-value{color:var(--dsw-alias-state-error-primary,#f85149)}
.dsh-hm-badge{flex:none;padding:1px 6px;border-radius:999px;font-size:10px;line-height:15px;background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d29922) 14%,transparent);color:var(--dsw-alias-state-warn-secondary,var(--dsw-alias-state-warn-primary,#d29922))}
.dsh-hm-badge-muted{background:color-mix(in srgb,currentColor 8%,transparent);color:inherit;opacity:.6}
.dsh-hm-label{font-size:10.5px;line-height:1.4;letter-spacing:.02em;opacity:.62}
.dsh-hm-value{font-size:11.5px;line-height:1.4;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-hm-hero{display:flex;justify-content:space-between;align-items:flex-end;gap:12px;margin-top:12px}
.dsh-hm-hero-value{margin-top:1px;font-size:26px;font-weight:600;line-height:1.05;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.dsh-hm-hero-meta{display:grid;gap:3px;justify-items:end;font-size:10.5px;opacity:.58;font-variant-numeric:tabular-nums;text-align:right}
.dsh-hm-spark{display:block;width:100%;height:36px;margin-top:9px;color:var(--dsw-alias-state-success-primary,#3fb950);overflow:visible}
.dsh-hm-spark-warn{color:var(--dsw-alias-state-warn-primary,#d29922)}
.dsh-hm-spark-danger{color:var(--dsw-alias-state-error-primary,#f85149)}
.dsh-hm-spark-idle{color:var(--dsw-alias-state-idle-primary,currentColor)}
.dsh-hm-spark-axis{stroke:color-mix(in srgb,currentColor 16%,transparent);stroke-width:1;vector-effect:non-scaling-stroke}
.dsh-hm-spark-line{stroke:currentColor;stroke-width:1.5;stroke-linejoin:round;stroke-linecap:round;opacity:.9}
.dsh-hm-section{margin-top:9px;padding-top:9px;border-top:.5px solid var(--dsw-alias-border-l1,currentColor)}
.dsh-hm-line{display:flex;justify-content:space-between;align-items:baseline;gap:12px;min-width:0}
.dsh-hm-line .dsh-hm-value{flex:none;max-width:72%}
.dsh-hm-bar{height:5px;margin-top:7px;overflow:hidden;border-radius:999px;background:color-mix(in srgb,currentColor 10%,transparent)}
.dsh-hm-fill{height:100%;border-radius:999px;background:var(--dsw-alias-state-business-primary,#4493f8);transition:width .25s ease}
.dsh-hm-bar.dsh-hm-tone-ok .dsh-hm-fill{background:var(--dsw-alias-state-success-primary,#3fb950)}
.dsh-hm-bar.dsh-hm-tone-warn .dsh-hm-fill{background:var(--dsw-alias-state-warn-primary,#d29922)}
.dsh-hm-bar.dsh-hm-tone-danger .dsh-hm-fill{background:var(--dsw-alias-state-error-primary,#f85149)}
.dsh-hm-subsection{margin-top:10px}
.dsh-hm-net{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:7px}
.dsh-hm-net-cell{display:flex;align-items:baseline;gap:6px;min-width:0;padding:6px 8px;border-radius:var(--dsw-radius-sm,6px);background:color-mix(in srgb,currentColor 5%,transparent)}
.dsh-hm-net-arrow{flex:none;font-size:13px;line-height:1;opacity:.66}
.dsh-hm-net-value{font-size:12.5px;font-weight:550;line-height:1.3;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsh-hm-net-label{margin-left:auto;font-size:10px;opacity:.52;white-space:nowrap}
.dsh-hm-details{display:grid;gap:7px;margin-top:10px}
.dsh-hm-detail{display:flex;justify-content:space-between;align-items:baseline;gap:12px;min-width:0}
.dsh-hm-detail .dsh-hm-value{max-width:70%;text-align:right}
.dsh-hm-hint{margin-top:4px;font-size:10.5px;opacity:.56}
.dsh-hm-tone-text.dsh-hm-tone-warn{color:var(--dsw-alias-state-warn-secondary,inherit);opacity:1}
.dsh-hm-tone-text.dsh-hm-tone-danger{color:var(--dsw-alias-state-error-primary,inherit);opacity:1}
.dsh-hm-banner{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:10px;padding:6px 8px;border-radius:var(--dsw-radius-sm,6px);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#f85149) 10%,transparent);color:var(--dsw-alias-state-error-primary,#f85149);font-size:10.5px}
.dsh-hm-banner-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-hm-retry{flex:none;padding:2px 7px;border:1px solid currentColor;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:inherit;font:inherit;font-size:10.5px;line-height:1.5;cursor:pointer;appearance:none}
.dsh-hm-retry:hover{background:color-mix(in srgb,currentColor 10%,transparent)}
.dsh-hm-retry-block{margin-top:12px;align-self:flex-start}
.dsh-hm-skeleton-group{display:grid;gap:11px;margin-top:16px}
.dsh-hm-skeleton{height:9px;width:100%;border-radius:5px;background:color-mix(in srgb,currentColor 10%,transparent);animation:dsh-hm-pulse 1.5s ease-in-out infinite}
.dsh-hm-skeleton-short{width:76%}
.dsh-hm-skeleton-tiny{width:48%}
@keyframes dsh-hm-pulse{0%,100%{opacity:.35}50%{opacity:.75}}
.dsh-hm-foot{display:flex;justify-content:space-between;gap:10px;margin-top:10px;padding-top:8px;border-top:.5px solid var(--dsw-alias-border-l1,currentColor);font-size:10px;line-height:1.4;opacity:.5}
.dsh-hm-foot span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-hm-foot-hint{flex:none;opacity:.9}
@media (prefers-reduced-motion:reduce){.dsh-hm-panel{animation:none}.dsh-hm-fill{transition:none}.dsh-hm-skeleton{animation:none}.dsh-hm-switch,.dsh-hm-switch-knob{transition:none}}
.dsh-hm-hero-layer{display:contents}
.dsh-hm-hero-seat{position:absolute;top:12px;right:16px;z-index:1;display:flex;align-items:center;justify-content:flex-end}
.dsh-hm-hero-seat .dsh-hm-root{height:auto}
.dsh-hm-setting{display:flex;align-items:center;justify-content:space-between;gap:24px;padding:16px 0;border-bottom:.5px solid var(--dsw-alias-border-l2,color-mix(in srgb,currentColor 18%,transparent))}
.dsh-hm-setting-text{min-width:0}
.dsh-hm-setting-title{font-size:14px;line-height:20px;color:var(--dsw-alias-label-primary,inherit)}
.dsh-hm-setting-desc{margin-top:4px;color:var(--dsw-alias-label-secondary,inherit);font-size:12px;line-height:18px}
.dsh-hm-switch{box-sizing:border-box;flex:none;display:inline-flex;align-items:center;width:36px;height:20px;margin:0;padding:2px;border:0;border-radius:999px;background:var(--dsw-alias-interactive-bg-active,color-mix(in srgb,currentColor 16%,transparent));cursor:pointer;appearance:none;-webkit-appearance:none;transition:background-color .12s ease}
.dsh-hm-switch[aria-checked="true"]{background:var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary,currentColor))}
.dsh-hm-switch:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,currentColor);outline-offset:2px}
/* The knob carries absolute contrast on both the grey off-track and the accent
   on-track, so it keeps the neutral white static token rather than a theme alias. */
.dsh-hm-switch-knob{display:block;width:16px;height:16px;border-radius:50%;background:var(--dsw-static-neutral-bluish-00,#fff);box-shadow:0 1px 2px rgba(0,0,0,.25);transition:transform .12s ease}
.dsh-hm-switch[aria-checked="true"] .dsh-hm-switch-knob{transform:translateX(16px)}
`

    function installStyles() {
      if (typeof document === 'undefined') return
      if (document.querySelector(`style[data-plugin-css="${STYLE_ID}"]`) !== null) return
      const tag = document.createElement('style')
      tag.dataset.plugin = 'dsh-host-metrics'
      tag.dataset.pluginCss = STYLE_ID
      tag.textContent = css
      document.head.appendChild(tag)
    }

    installStyles()

    const inject = ['slots', 'locale']

    function apply(ctx) {
      ctx.effect(
        () => ctx.locale.register('host-metrics', { en, zh }),
        'host-metrics: dictionaries',
      )
      ctx.slots.inject(SLOT, () =>
        ctx.slots.register(
          {
            name: SLOT,
            id: 'host-metrics',
            order: 10,
            locale: 'host-metrics',
          },
          HostMetrics,
        ),
      )
      ctx.slots.inject('conversation.hero.frame', () =>
        ctx.slots.register(
          {
            name: 'conversation.hero.frame',
            id: 'host-metrics-hero',
            order: 20,
            locale: 'host-metrics',
          },
          HeroFrameLayer,
        ),
      )
      ctx.slots.inject('settings.general.item', () =>
        ctx.slots.register(
          {
            name: 'settings.general.item',
            id: 'host-metrics',
            order: 30,
            locale: 'host-metrics',
          },
          VisibilitySwitch,
        ),
      )
    }

    return { inject, apply }
  },
})