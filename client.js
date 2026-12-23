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
    /**
     * localStorage key of the display switch. Absent means shown; only the
     * off state is stored so the default needs no first visit to settle.
     */
    const VISIBILITY_KEY = 'dsh.host-metrics.visible'
    // Browser-owned display choices. `poll-ms` caps how often this tab asks
    // for data; the Host's `intervalMs` stays the floor, so a slower choice
    // only lowers request frequency and can never speed the sampler up.
    const POLL_KEY = 'dsh.host-metrics.poll-ms'
    const POLL_CHOICES = [5000, 10000, 30000]
    const TOP_ROWS_KEY = 'dsh.host-metrics.top-rows'
    const TOP_DEFAULT_ROWS = 5
    const TOP_MAX_ROWS = 10

    const zh = {
      cpu: 'CPU',
      memory: '内存',
      memoryShort: '内存',
      disk: '磁盘',
      network: '网络',
      networkDown: '下行',
      networkUp: '上行',
      load: '负载',
      loadHost: '负载（宿主机）',
      hostCores: '宿主机 {n} 核',
      swap: '交换分区',
      uptime: '运行时长',
      process: 'DSH 进程',
      processor: '处理器',
      container: '容器',
      temperature: '温度',
      cores: '{n} 核',
      coresLimit: '上限 {n} 核',
      detailLoad: '1 分 {one} · 5 分 {five} · 15 分 {fifteen}',
      loadCalm: '运行流畅',
      loadBusy: '偏忙',
      loadHeavy: '过载',
      durationDays: '{days} 天 {hours} 小时',
      durationHours: '{hours} 小时 {minutes} 分',
      durationMinutes: '{minutes} 分',
      processDetail: 'PID {pid} · 常驻 {rss}',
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
      topProcesses: '进程前 {n}',
      topCpu: '按 CPU',
      topMemory: '按内存',
      topSampling: '采样中…',
      topEmpty: '无显著占用',
      settingRefreshTitle: '刷新间隔',
      settingRefreshDescription: '所有指标共用；不会快于 Host 的 intervalMs。',
      settingFollowHostSeconds: '跟随 Host（{n} 秒）',
      settingProcessTitle: '进程榜',
      settingRowsLabel: '显示条数',
      rowsOption: '{n} 条',
      secondsOption: '{n} 秒',
      pillLoading: '主机资源：正在读取。',
      pillError: '主机资源：连接中断。',
      panelLabel: '主机资源',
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
      loadHost: 'Load (host)',
      hostCores: 'host {n} cores',
      swap: 'Swap',
      uptime: 'Uptime',
      process: 'DSH process',
      processor: 'Processor',
      container: 'Container',
      temperature: 'Temp',
      cores: '{n} cores',
      coresLimit: '{n}-core limit',
      detailLoad: '1m {one} · 5m {five} · 15m {fifteen}',
      loadCalm: 'smooth',
      loadBusy: 'busy',
      loadHeavy: 'overloaded',
      durationDays: '{days}d {hours}h',
      durationHours: '{hours}h {minutes}m',
      durationMinutes: '{minutes}m',
      processDetail: 'PID {pid} · RSS {rss}',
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
      topProcesses: 'Top {n} processes',
      topCpu: 'by CPU',
      topMemory: 'by memory',
      topSampling: 'Sampling…',
      topEmpty: 'Nothing significant',
      settingRefreshTitle: 'Refresh interval',
      settingRefreshDescription: 'Shared by every reading; never faster than the Host intervalMs.',
      settingFollowHostSeconds: 'Follow Host ({n}s)',
      settingProcessTitle: 'Process ranking',
      settingRowsLabel: 'Rows',
      rowsOption: '{n} rows',
      secondsOption: '{n}s',
      pillLoading: 'Host metrics: loading.',
      pillError: 'Host metrics: connection lost.',
      panelLabel: 'Host metrics',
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
      snapshot: { status: 'idle', data: null, error: null },
      timer: null,
      controller: null,
      inFlight: false,
      failures: 0,
      interval: INTERVAL_FALLBACK,
      visibilityBound: false,
      // Number of expanded panels; the only reason to ask for a process
      // ranking. A counter keeps two mounted surfaces from cancelling out.
      topOpen: 0,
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
      let delay = pollDelay()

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
          })
          delay = pollDelay()
        }
      } catch (error) {
        if (store.listeners.size === 0) return
        store.failures = Math.min(store.failures + 1, 5)
        publish({
          status: store.snapshot.data ? 'ok' : 'error',
          error: classifyError(error),
        })
        const base = pollDelay()
        delay = Math.min(Math.max(BACKOFF_MAX_MS, base), base * 2 ** store.failures)
      } finally {
        clearTimeout(timeout)
        if (store.controller === controller) store.controller = null
        store.inFlight = false
        if (store.listeners.size > 0 && !document.hidden) schedule(delay)
      }
    }

    async function fetchMetrics(signal) {
      const url = new URL('api/host-metrics', document.baseURI)
      // A ranking is a separate, on-demand cost: ask for it only while the
      // panel is expanded. The Host still throttles its own scans.
      if (store.topOpen > 0 && topRows(store.snapshot.data)) {
        url.searchParams.set('top', '1')
        url.searchParams.set('n', readStoredRows())
      }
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
     * Process ranking preferences: two display choices owned by this browser.
     * The Host keeps the scan floor (`processScanMs`), so a browser can slow
     * scans but never speed them up.
     * ------------------------------------------------------------------ */

    function readStoredNumber(key) {
      try {
        if (typeof localStorage === 'undefined') return null
        const raw = localStorage.getItem(key)
        if (raw === null || raw === '') return null
        const value = Number(raw)
        return Number.isFinite(value) ? value : null
      } catch {
        return null
      }
    }

    function writeStoredNumber(key, value) {
      try {
        if (typeof localStorage === 'undefined') return
        if (value === null || value === '') localStorage.removeItem(key)
        else localStorage.setItem(key, String(value))
      } catch {
        // A browser that refuses local storage keeps the choice for this tab.
      }
    }

    function readStoredRows() {
      const value = readStoredNumber(TOP_ROWS_KEY)
      return value !== null && value >= TOP_MAX_ROWS ? String(TOP_MAX_ROWS) : String(TOP_DEFAULT_ROWS)
    }

    function readStoredPoll() {
      const value = readStoredNumber(POLL_KEY)
      return value !== null && POLL_CHOICES.includes(Number(value)) ? String(value) : ''
    }

    /** Browser poll cap in ms; 0 means follow the Host interval. */
    function readPollPref() {
      const value = readStoredPoll()
      return value === '' ? 0 : Number(value)
    }

    /** Delay for the shared poll loop: the Host interval or slower. */
    function pollDelay() {
      return Math.max(store.interval, readPollPref())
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

    /** "1.34 / 1.70 GB" when both values share a unit, else both units stay. */
    function fmtPair(usedBytes, totalBytes) {
      if (!Number.isFinite(usedBytes) || !Number.isFinite(totalBytes)) return '—'
      const used = fmtBytes(usedBytes)
      const total = fmtBytes(totalBytes)
      const cut = used.lastIndexOf(' ')
      const unit = total.slice(total.lastIndexOf(' ') + 1)
      return cut > 0 && used.slice(cut + 1) === unit
        ? `${used.slice(0, cut)} / ${total}`
        : `${used} / ${total}`
    }

    function fmtLoad(value) {
      return Number.isFinite(value) ? value.toFixed(2) : '—'
    }

    /** Status word for the load dial; the 1/5/15 values live in its tooltip. */
    function loadStatus(t, pct) {
      if (!Number.isFinite(pct)) return t('missing')
      if (pct >= 90) return t('loadHeavy')
      if (pct >= 75) return t('loadBusy')
      return t('loadCalm')
    }

    function ageSeconds(data) {
      return Math.max(0, Math.round((Date.now() - data.sampledAt) / 1000))
    }

    function isStale(data) {
      const host = Number.isFinite(data.intervalMs)
        ? data.intervalMs
        : INTERVAL_FALLBACK
      // A browser that polls slower than the Host must not look "stale"
      // simply because it skipped a tick: judge age against its own cadence.
      return Date.now() - data.sampledAt > Math.max(host, readPollPref()) * 3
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

    /** Append a Host-supplied volume identity without inventing one. */
    function volumeSuffix(volume) {
      return typeof volume === 'string' && volume.trim() !== '' ? ` ${volume.trim()}` : ''
    }

    function diskName(t, disk) {
      return `${t('disk')}${volumeSuffix(disk?.volume)}`
    }

    function metricLabel(t, metric) {
      return `${t(metric.labelKey)}${metric.key === 'disk' ? volumeSuffix(metric.volume) : ''}`
    }

    /**
     * The three pressure metrics, in the order the panel shows them. `key`
     * identifies a metric; `labelKey` names it in the dictionary. The disk
     * carries its volume identity when the Host supplies one.
     */
    function metricSnapshot(cpuPct, memoryPct, diskPct, diskVolume) {
      return [
        { key: 'cpu', labelKey: 'cpu', pct: cpuPct },
        { key: 'memory', labelKey: 'memory', pct: memoryPct },
        { key: 'disk', labelKey: 'disk', pct: diskPct, volume: diskVolume },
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

    /**
     * Ranking rows the panel should draw, or null when this Host cannot rank
     * processes (`top` is null off Linux). The strip is drawn whenever the
     * panel is open, so a short spike cannot make it flicker away; the Host
     * still only scans while the panel asks.
     */
    function topRows(data, count = Number(readStoredRows())) {
      const top = data?.top
      if (!top) return null
      const rows = Number.isFinite(count) ? count : TOP_DEFAULT_ROWS
      return {
        rows,
        cpu: Array.isArray(top.cpu) ? top.cpu.slice(0, rows) : null,
        memory: Array.isArray(top.memory) ? top.memory.slice(0, rows) : null,
      }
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

    /* ------------------------------------------------------------------ *
     * Presentational components
     * ------------------------------------------------------------------ */

    /**
     * One radial gauge: a 76px ring with the whole-number percentage in the
     * middle and exact context underneath. The arc carries the tone, so a
     * warning reads before the number does.
     */
    function Dial({ label, pct, tone, foot, title }) {
      const value = Number.isFinite(pct) ? clampPct(pct) : null
      const arc = value === null ? 0 : value
      const aria = value === null ? label : `${label} ${Math.round(value)}%`
      return h(
        'div',
        { className: 'dsh-hm-dial-cell' },
        h(
          'div',
          {
            className: `dsh-hm-dial dsh-hm-tone-${tone}`,
            role: 'img',
            'aria-label': aria,
            title: title ?? aria,
          },
          h(
            'svg',
            { viewBox: '0 0 76 76', 'aria-hidden': 'true' },
            h('circle', { className: 'dsh-hm-dial-track', cx: 38, cy: 38, r: 32 }),
            h('circle', {
              className: 'dsh-hm-dial-arc',
              cx: 38,
              cy: 38,
              r: 32,
              pathLength: 100,
              strokeDasharray: `${arc} ${100 - arc}`,
            }),
          ),
          h(
            'div',
            { className: 'dsh-hm-dial-center' },
            h(
              'div',
              { className: 'dsh-hm-dial-pct' },
              h(
                'span',
                { className: 'dsh-hm-dial-num' },
                value === null ? '—' : String(Math.round(value)),
              ),
              value === null ? null : h('span', { className: 'dsh-hm-dial-unit' }, '%'),
            ),
            h('span', { className: 'dsh-hm-dial-name' }, label),
          ),
        ),
        h('span', { className: 'dsh-hm-dial-foot' }, foot),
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
      const { data, error, status } = snapshot
      if (!data) {
        if (status === 'error') return h(EmptyErrorPanel, { t, error, onRetry })
        return h(LoadingPanel, { t })
      }

      const stale =
        Boolean(error) || Boolean(data.stale) || status === 'error' || isStale(data)
      const cpu = data.cpu ?? {}
      const memory = data.memory
      const disk = data.disk
      const diskLabel = diskName(t, disk)
      const network = data.network
      const cgroup = data.cgroup
      const thermal = data.thermal
      const processInfo = data.process
      const hostCores =
        finiteOrNull(data.host?.cores)
        ?? finiteOrNull(data.host?.availableParallelism)
        ?? null
      const cores = finiteOrNull(data.cpu?.capacityCores) ?? hostCores ?? null
      const cpuLimit = data.cpu?.source === 'cgroup'
      const coreLabel = cores === null
        ? null
        : cpuLimit
          ? t('coresLimit', { n: cores })
          : t('cores', { n: cores })
      const swap =
        memory && memory.swapTotalBytes > 0
          ? { used: memory.swapUsedBytes, total: memory.swapTotalBytes, pct: memory.swapUsedPct }
          : null

      const procs = topRows(data)
      const cpuRows = procs?.cpu ?? []
      const memRows = procs?.memory ?? []
      // The policy arrives with every Linux snapshot; the rows only after the
      // first on-demand scan.
      const procsPending = procs !== null && procs.cpu === null && procs.memory === null
      const procsEmpty =
        procs !== null && !procsPending && cpuRows.length === 0 && memRows.length === 0
      const procRow = (row, value, kind) =>
        h(
          'div',
          { className: 'dsh-hm-proc-row', key: `${kind}-${row.pid}` },
          h(
            'span',
            { className: 'dsh-hm-proc-name', title: `${row.name} · PID ${row.pid}` },
            row.name,
          ),
          h('span', { className: 'dsh-hm-proc-value' }, value),
        )
      const procCols = (cpuRows.length > 0 ? 1 : 0) + (memRows.length > 0 ? 1 : 0)
      const procList = procs
        ? h(
            'div',
            { className: 'dsh-hm-proc-section' },
            h('div', { className: 'dsh-hm-proc-title' }, t('topProcesses', { n: procs.rows })),
            procsPending
              ? h('div', { className: 'dsh-hm-hint' }, t('topSampling'))
              : procsEmpty
                ? h('div', { className: 'dsh-hm-hint' }, t('topEmpty'))
                : h(
                    'div',
                    {
                      className: 'dsh-hm-proc-cols',
                      style: {
                        gridTemplateColumns: `repeat(${procCols || 1}, minmax(0, 1fr))`,
                      },
                    },
                    cpuRows.length > 0
                      ? h(
                          'div',
                          { className: 'dsh-hm-proc-col' },
                          h('div', { className: 'dsh-hm-proc-col-title' }, t('topCpu')),
                          ...cpuRows.map(row => procRow(row, fmtPct(row.cpuPct), 'cpu')),
                        )
                      : null,
                    memRows.length > 0
                      ? h(
                          'div',
                          { className: 'dsh-hm-proc-col' },
                          h('div', { className: 'dsh-hm-proc-col-title' }, t('topMemory')),
                          ...memRows.map(row => procRow(row, fmtBytes(row.rssBytes), 'mem')),
                        )
                      : null,
                  ),
          )
        : null

      const containerMemory = cgroup?.memoryLimitBytes
        ? cgroup.memoryUsedBytes !== null && cgroup.memoryUsedBytes !== undefined
          ? `${fmtBytes(cgroup.memoryUsedBytes)} / ${fmtBytes(cgroup.memoryLimitBytes)}`
          : fmtBytes(cgroup.memoryLimitBytes)
        : null
      const containerCpuCores =
        finiteOrNull(cgroup?.cpuCapacityCores) ?? finiteOrNull(cgroup?.cpuQuotaCores)
      const containerParts = []
      if (containerCpuCores) {
        containerParts.push(`${t('cpu')} ${t('coresLimit', { n: containerCpuCores })}`)
      }
      if (containerMemory) containerParts.push(`${t('memory')} ${containerMemory}`)
      // Only a warning or danger metric earns the pressure line; a stale
      // snapshot is a freshness problem, not a capacity one.
      const worst = worstMetric(
        metricSnapshot(
          finiteOrNull(cpu.usagePct),
          finiteOrNull(memory?.usedPct),
          finiteOrNull(disk?.usedPct),
          disk?.volume,
        ),
      )
      const worstTone = worst ? toneFor(worst.pct) : 'idle'
      const pressure =
        worst && (worstTone === 'warn' || worstTone === 'danger') ? worst : null

      const dials = [
        h(Dial, {
          key: 'cpu',
          label: t('cpu'),
          pct: cpu.usagePct,
          tone: toneFor(cpu.usagePct),
          foot: coreLabel ?? '—',
          title: `${t('cpu')} ${fmtPct(cpu.usagePct, 1)}${coreLabel ? ` · ${coreLabel}` : ''}${cpuLimit && hostCores ? ` · ${t('hostCores', { n: hostCores })}` : ''}`,
        }),
        h(Dial, {
          key: 'memory',
          label: t('memory'),
          pct: memory?.usedPct,
          tone: toneFor(memory?.usedPct),
          foot: memory ? fmtPair(memory.usedBytes, memory.totalBytes) : t('missing'),
          title: memory
            ? `${t('memory')} ${fmtPct(memory.usedPct, 1)} · ${fmtBytes(memory.usedBytes)} / ${fmtBytes(memory.totalBytes)}`
            : t('missing'),
        }),
        h(Dial, {
          key: 'disk',
          label: diskLabel,
          pct: disk?.usedPct,
          tone: toneFor(disk?.usedPct),
          foot: disk ? fmtPair(disk.usedBytes, disk.totalBytes) : t('notAvailable'),
          title: disk
            ? `${diskLabel} ${fmtPct(disk.usedPct, 1)} · ${fmtBytes(disk.usedBytes)} / ${fmtBytes(disk.totalBytes)}`
            : t('notAvailable'),
        }),
      ]
      if (Array.isArray(cpu.load) && Number.isFinite(cpu.loadPct)) {
        const loadLabel = cpuLimit ? t('loadHost') : t('load')
        dials.push(
          h(Dial, {
            key: 'load',
            label: loadLabel,
            pct: cpu.loadPct,
            tone: toneFor(cpu.loadPct),
            foot: loadStatus(t, cpu.loadPct),
            title: `${loadLabel} ${fmtPct(cpu.loadPct, 1)} · ${t('detailLoad', {
              one: fmtLoad(cpu.load[0]),
              five: fmtLoad(cpu.load[1]),
              fifteen: fmtLoad(cpu.load[2]),
            })}${cpuLimit && hostCores ? ` · ${t('hostCores', { n: hostCores })}` : ''}`,
          }),
        )
      }

      const pressureLine = pressure
        ? h(
            'div',
            { className: `dsh-hm-pressure dsh-hm-tone-${worstTone}` },
            h('span', { className: 'dsh-hm-pressure-dot', 'aria-hidden': 'true' }),
            h('span', { className: 'dsh-hm-pressure-lead' }, t('pressureLead')),
            h(
              'span',
              { className: 'dsh-hm-pressure-value' },
              `${metricLabel(t, pressure)} ${fmtPct(pressure.pct)}`,
            ),
            pressure.key === 'memory' && memory
              ? h(
                  'span',
                  { className: 'dsh-hm-pressure-extra' },
                  `· ${fmtBytes(memory.usedBytes)} / ${fmtBytes(memory.totalBytes)}`,
                )
              : pressure.key === 'disk' && disk
                ? h(
                    'span',
                    { className: 'dsh-hm-pressure-extra' },
                    `· ${t('freeLeft', { free: fmtBytes(disk.freeBytes) })}`,
                  )
                : null,
          )
        : null

      const netRow = network
        ? h(
            'div',
            { className: 'dsh-hm-net' },
            h('span', { className: 'dsh-hm-net-label' }, t('network')),
            h(
              'span',
              { className: 'dsh-hm-net-rates' },
              h(
                'span',
                {
                  className: 'dsh-hm-net-rate',
                  'aria-label': `${t('networkDown')} ${fmtRate(network.rxBps)}`,
                },
                h('span', { className: 'dsh-hm-net-arrow', 'aria-hidden': 'true' }, '↓'),
                fmtRate(network.rxBps),
              ),
              h(
                'span',
                {
                  className: 'dsh-hm-net-rate',
                  'aria-label': `${t('networkUp')} ${fmtRate(network.txBps)}`,
                },
                h('span', { className: 'dsh-hm-net-arrow', 'aria-hidden': 'true' }, '↑'),
                fmtRate(network.txBps),
              ),
            ),
          )
        : null

      const meta = [
        h(Detail, {
          key: 'uptime',
          label: t('uptime'),
          value: fmtDuration(data.uptimeSec, t),
        }),
        processInfo
          ? h(Detail, {
              key: 'process',
              label: t('process'),
              value: t('processDetail', {
                pid: processInfo.pid,
                rss: fmtBytes(processInfo.rssBytes),
              }),
            })
          : null,
        swap
          ? h(Detail, {
              key: 'swap',
              label: t('swap'),
              value: `${fmtBytes(swap.used)} / ${fmtBytes(swap.total)} · ${fmtPct(swap.pct)}`,
            })
          : null,
        data.host?.cpuModel
          ? h(Detail, {
              key: 'processor',
              label: t('processor'),
              value: `${data.host.cpuModel}${data.host.arch ? ` · ${data.host.arch}` : ''}`,
            })
          : null,
        thermal
          ? h(Detail, {
              key: 'thermal',
              label: t('temperature'),
              value: `${thermal.celsius.toFixed(1)} °C`,
              title: thermal.zone,
            })
          : null,
        cgroup && containerParts.length > 0
          ? h(Detail, {
              key: 'container',
              label: t('container'),
              value: containerParts.join(' · '),
            })
          : null,
      ]

      return h(
        React.Fragment,
        null,
        h(PanelHeader, { t, data, error, stale }),
        error && error.code !== 'warming'
          ? h(ErrorBanner, { t, error, onRetry })
          : null,
        pressureLine,
        h(
          'div',
          {
            className: 'dsh-hm-dials',
            style: { gridTemplateColumns: `repeat(${dials.length}, minmax(0, 1fr))` },
          },
          ...dials,
        ),
        netRow,
        h('div', { className: 'dsh-hm-meta' }, ...meta),
        procList,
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

      // The expanded panel is the only surface that may ask the Host to scan
      // processes. Closing it drops the demand, so the next poll stops asking.
      React.useEffect(() => {
        if (!open || !visible) return undefined
        store.topOpen += 1
        refreshNow()
        return () => {
          store.topOpen -= 1
        }
      }, [open, visible])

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
          const width = Math.min(380, window.innerWidth - margin * 2)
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
      const metrics = metricSnapshot(cpuPct, memoryPct, diskPct, data?.disk?.volume)
      // Keep the disk reading identifiable before and inside the panel.
      const diskLabel = diskName(t, data?.disk)
      const worst = data ? worstMetric(metrics) : null
      const worstTone = worst ? toneFor(worst.pct) : 'idle'
      const diskTone = toneFor(diskPct)
      // Disk has no permanent seat in the pill; it only appears when it is
      // itself an offender, so a hot filesystem cannot hide behind a green dot.
      const showDisk = diskTone === 'warn' || diskTone === 'danger'
      const worstText = worst ? `${metricLabel(t, worst)} ${fmtPct(worst.pct)}` : ''
      const restText = metrics
        .filter(metric => metric !== worst && Number.isFinite(metric.pct))
        .map(metric => `${metricLabel(t, metric)} ${fmtPct(metric.pct)}`)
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
                  h(
                    'span',
                    { className: 'dsh-hm-key dsh-hm-disk-key', title: diskLabel },
                    diskLabel,
                  ),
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

    /**
     * One browser-side cap for every reading: the shared poll loop waits at
     * least this long, so the choice can only be slower than the Host's own
     * `intervalMs`. It sits outside the ranking row because it applies on
     * every platform, with or without a process ranking.
     */
    function RefreshSettings(props) {
      const live = useSnapshot(true)
      const snapshot = props?.snapshot ?? live
      const t = makeTranslate(props?.t)
      const [poll, setPoll] = React.useState(readStoredPoll())
      const label = t('settingRefreshTitle')
      const hostMs =
        Number.isFinite(snapshot?.data?.intervalMs) && snapshot.data.intervalMs > 0
          ? snapshot.data.intervalMs
          : INTERVAL_FALLBACK
      const hostSeconds = Math.round(hostMs / 1000)

      return h(
        'div',
        { className: 'dsh-hm-setting' },
        h(
          'div',
          { className: 'dsh-hm-setting-text' },
          h('div', { className: 'dsh-hm-setting-title' }, label),
          h('div', { className: 'dsh-hm-setting-desc' }, t('settingRefreshDescription')),
        ),
        h(
          'select',
          {
            className: 'dsh-hm-select',
            value: poll,
            'aria-label': label,
            onChange: event => {
              const value = event?.target?.value ?? ''
              setPoll(value)
              writeStoredNumber(POLL_KEY, value)
              // Apply a faster choice now instead of after the old delay.
              refreshNow()
            },
          },
          h('option', { value: '' }, t('settingFollowHostSeconds', { n: hostSeconds })),
          h('option', { value: '5000' }, t('secondsOption', { n: 5 })),
          h('option', { value: '10000' }, t('secondsOption', { n: 10 })),
          h('option', { value: '30000' }, t('secondsOption', { n: 30 })),
        ),
      )
    }

    /**
     * The process ranking row: row count only. The browser poll cap above
     * covers the refresh cadence, so this row appears just where the Host can
     * rank processes (Linux with a readable /proc).
     */
    function ProcessSettings(props) {
      // Poll only until the Host proves it ranks processes; a Host that
      // answers without `top` (macOS/Windows) stops the loop for this row.
      const known = store.snapshot.data
      const live = useSnapshot(!known || Boolean(known.top))
      const snapshot = props?.snapshot ?? live
      const t = makeTranslate(props?.t)
      const [rows, setRows] = React.useState(readStoredRows())
      const label = t('settingProcessTitle')
      const top = snapshot?.data?.top ?? null
      if (!top) return null

      return h(
        'div',
        { className: 'dsh-hm-setting' },
        h('div', { className: 'dsh-hm-setting-text' }, h('div', { className: 'dsh-hm-setting-title' }, label)),
        h(
          'select',
          {
            className: 'dsh-hm-select',
            value: rows,
            'aria-label': t('settingRowsLabel'),
            onChange: event => {
              const value = event?.target?.value ?? ''
              setRows(value)
              writeStoredNumber(TOP_ROWS_KEY, value)
            },
          },
          h('option', { value: '5' }, t('rowsOption', { n: 5 })),
          h('option', { value: '10' }, t('rowsOption', { n: 10 })),
        ),
      )
    }

    /**
     * One titled General Settings group holding the three host-metrics
     * preferences, so they no longer mix into the default Preferences group.
     */
    function HostMetricsGroup({ renderSlot }) {
      return renderSlot('settings.general.group.host-metrics.item', {})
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
.dsh-hm-disk-key{max-width:12ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-hm-sep{flex:none;width:1px;height:10px;background:var(--dsw-alias-border-l1,currentColor);opacity:.7}
.dsh-hm-pill .dsh-hm-value{font-size:11.5px;font-weight:550;line-height:1;font-variant-numeric:tabular-nums}
.dsh-hm-tone-text.dsh-hm-tone-warn{color:var(--dsw-alias-state-warn-secondary,var(--dsw-alias-state-warn-primary,inherit));opacity:1}
.dsh-hm-tone-text.dsh-hm-tone-danger{color:var(--dsw-alias-state-error-primary,inherit);opacity:1}
.dsh-hm-panel{position:fixed;z-index:1000;box-sizing:border-box;width:380px;max-width:calc(100vw - 16px);padding:14px;overflow-y:auto;overscroll-behavior:contain;border:.5px solid var(--dsw-alias-border-l1,currentColor);border-radius:var(--dsw-radius-lg,12px);background:var(--dsw-specific-menu,Canvas);color:var(--dsw-alias-label-primary,CanvasText);box-shadow:var(--dsw-elevation-prominent,0 12px 32px rgba(0,0,0,.18));backdrop-filter:var(--dsw-menu-backdrop-filter);font-family:inherit;font-size:12px;line-height:1.45;animation:dsh-hm-in .12s ease-out}
.dsh-hm-panel *{box-sizing:border-box}
.dsh-hm-panel:focus{outline:none}
@keyframes dsh-hm-in{from{opacity:0;transform:translateY(-3px)}to{opacity:1;transform:none}}
.dsh-hm-head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px}
.dsh-hm-head-main{min-width:0}
.dsh-hm-title{font-size:13px;font-weight:600;letter-spacing:.01em}
.dsh-hm-sub{margin-top:3px;font-size:10.5px;opacity:.56;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-hm-pressure{display:flex;align-items:baseline;flex-wrap:wrap;gap:6px;margin-top:11px;font-size:10.5px;line-height:1.5;color:var(--dsw-alias-label-secondary,inherit)}
.dsh-hm-pressure-dot{flex:none;width:5px;height:5px;border-radius:50%;background:currentColor;align-self:center}
.dsh-hm-pressure-lead{opacity:.65}
.dsh-hm-pressure-value{font-weight:550;font-variant-numeric:tabular-nums}
.dsh-hm-pressure-extra{opacity:.65;font-variant-numeric:tabular-nums}
.dsh-hm-pressure.dsh-hm-tone-warn .dsh-hm-pressure-dot,.dsh-hm-pressure.dsh-hm-tone-warn .dsh-hm-pressure-value{color:var(--dsw-alias-state-warn-secondary,var(--dsw-alias-state-warn-primary,#d29922))}
.dsh-hm-pressure.dsh-hm-tone-danger .dsh-hm-pressure-dot,.dsh-hm-pressure.dsh-hm-tone-danger .dsh-hm-pressure-value{color:var(--dsw-alias-state-error-primary,#f85149)}
.dsh-hm-badge{flex:none;padding:1px 6px;border-radius:999px;font-size:10px;line-height:15px;background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d29922) 14%,transparent);color:var(--dsw-alias-state-warn-secondary,var(--dsw-alias-state-warn-primary,#d29922))}
.dsh-hm-badge-muted{background:color-mix(in srgb,currentColor 8%,transparent);color:inherit;opacity:.6}
.dsh-hm-label{font-size:10px;line-height:1.4;letter-spacing:.02em;opacity:.62}
.dsh-hm-value{font-size:11px;line-height:1.4;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-hm-dials{display:grid;margin-top:16px;animation:dsh-hm-dials-in .18s ease-out}
@keyframes dsh-hm-dials-in{from{opacity:0;transform:translateY(3px)}to{opacity:1;transform:none}}
.dsh-hm-dial-cell{display:flex;flex-direction:column;align-items:center;gap:7px;min-width:0}
.dsh-hm-dial{position:relative;width:76px;max-width:100%;aspect-ratio:1;flex:none}
.dsh-hm-dial svg{display:block;width:100%;height:100%;transform:rotate(-90deg)}
.dsh-hm-dial-track{fill:none;stroke:color-mix(in srgb,currentColor 10%,transparent);stroke-width:4.5}
.dsh-hm-dial-arc{fill:none;stroke:currentColor;stroke-width:5;stroke-linecap:round}
.dsh-hm-dial.dsh-hm-tone-ok .dsh-hm-dial-arc{color:var(--dsw-alias-state-success-primary,#3fb950)}
.dsh-hm-dial.dsh-hm-tone-warn .dsh-hm-dial-arc{color:var(--dsw-alias-state-warn-primary,#d29922)}
.dsh-hm-dial.dsh-hm-tone-danger .dsh-hm-dial-arc{color:var(--dsw-alias-state-error-primary,#f85149)}
.dsh-hm-dial.dsh-hm-tone-idle .dsh-hm-dial-arc{color:currentColor;opacity:.25}
.dsh-hm-dial-center{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;pointer-events:none}
.dsh-hm-dial-pct{position:relative;display:flex;align-items:flex-start;justify-content:center;line-height:1}
.dsh-hm-dial-num{font-size:19px;font-weight:600;line-height:1;letter-spacing:-.035em;font-variant-numeric:tabular-nums}
.dsh-hm-dial-unit{font-size:9px;line-height:1;opacity:.6}
.dsh-hm-dial-name{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:9.5px;line-height:1;letter-spacing:.04em;opacity:.62}
.dsh-hm-dial-foot{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:9.5px;line-height:1.2;opacity:.6;font-variant-numeric:tabular-nums}
.dsh-hm-net{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-top:15px;font-size:10.5px}
.dsh-hm-net-label{opacity:.62}
.dsh-hm-net-rates{display:flex;gap:14px;font-variant-numeric:tabular-nums}
.dsh-hm-net-rate{display:inline-flex;align-items:baseline;gap:4px;white-space:nowrap}
.dsh-hm-net-arrow{font-size:12px;line-height:1;opacity:.45}
.dsh-hm-meta{display:grid;grid-template-columns:1fr 1fr;gap:9px 18px;margin-top:14px}
.dsh-hm-detail{display:flex;flex-direction:column;gap:2px;min-width:0}
.dsh-hm-detail .dsh-hm-label{opacity:.55}
.dsh-hm-detail .dsh-hm-value{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-hm-proc-section{margin-top:16px}
.dsh-hm-proc-title{font-size:11px;font-weight:600}
.dsh-hm-proc-cols{display:grid;gap:0 18px;margin-top:8px}
.dsh-hm-proc-col{min-width:0}
.dsh-hm-proc-col-title{font-size:9.5px;opacity:.55;margin-bottom:4px}
.dsh-hm-proc-row{display:flex;align-items:baseline;justify-content:space-between;gap:8px;font-size:10.5px;padding:2.5px 0;font-variant-numeric:tabular-nums}
.dsh-hm-proc-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.92}
.dsh-hm-proc-value{flex:none;opacity:.7}
.dsh-hm-hint{margin-top:4px;font-size:10.5px;opacity:.56}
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
.dsh-hm-foot{display:flex;justify-content:space-between;gap:10px;margin-top:14px;padding-top:8px;border-top:.5px solid var(--dsw-alias-border-l1,currentColor);font-size:9.5px;line-height:1.4;opacity:.55}
.dsh-hm-foot span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-hm-foot-hint{flex:none;opacity:.9}
@media (prefers-reduced-motion:reduce){.dsh-hm-panel,.dsh-hm-dials{animation:none}.dsh-hm-skeleton{animation:none}.dsh-hm-switch,.dsh-hm-switch-knob{transition:none}}
.dsh-hm-hero-layer{display:contents}
.dsh-hm-hero-seat{position:absolute;top:12px;right:16px;z-index:1;display:flex;align-items:center;justify-content:flex-end}
.dsh-hm-hero-seat .dsh-hm-root{height:auto}
.dsh-hm-setting{display:flex;align-items:center;justify-content:space-between;gap:24px;padding:16px 0;border-bottom:.5px solid var(--dsw-alias-border-l2,color-mix(in srgb,currentColor 18%,transparent))}
.dsh-hm-setting-text{min-width:0}
.dsh-hm-setting-title{font-size:14px;line-height:20px;color:var(--dsw-alias-label-primary,inherit)}
.dsh-hm-setting-desc{margin-top:4px;color:var(--dsw-alias-label-secondary,inherit);font-size:12px;line-height:18px}
.dsh-hm-select{box-sizing:border-box;height:28px;min-width:104px;max-width:100%;padding:0 6px;border:.5px solid var(--dsw-alias-border-l1,currentColor);border-radius:var(--dsw-radius-sm,6px);background:transparent;color:inherit;font:inherit;font-size:12px;line-height:1;cursor:pointer}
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
      // Hot reload re-runs this module on the same page, so an existing tag
      // must be refreshed: a new stylesheet otherwise never reaches the DOM.
      let tag = document.querySelector(`style[data-plugin-css="${STYLE_ID}"]`)
      if (tag === null) {
        tag = document.createElement('style')
        tag.dataset.plugin = 'dsh-host-metrics'
        tag.dataset.pluginCss = STYLE_ID
        document.head.appendChild(tag)
      }
      tag.textContent = css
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
      const t = ctx.locale.bind('host-metrics')
      ctx.slots.inject('settings.general.group', () =>
        ctx.slots.register(
          {
            name: 'settings.general.group',
            id: 'host-metrics',
            order: 15,
            locale: 'host-metrics',
            label: () => t('panelLabel'),
            children: {
              'settings.general.group.host-metrics.item': { kind: 'list', scope: 'root' },
            },
          },
          HostMetricsGroup,
        ),
      )
      ctx.slots.inject('settings.general.group.host-metrics.item', () => {
        const stopSwitch = ctx.slots.register(
          {
            name: 'settings.general.group.host-metrics.item',
            id: 'host-metrics',
            order: 30,
            locale: 'host-metrics',
          },
          VisibilitySwitch,
        )
        const stopRefresh = ctx.slots.register(
          {
            name: 'settings.general.group.host-metrics.item',
            id: 'host-metrics-refresh',
            order: 31,
            locale: 'host-metrics',
          },
          RefreshSettings,
        )
        const stopProcess = ctx.slots.register(
          {
            name: 'settings.general.group.host-metrics.item',
            id: 'host-metrics-process',
            order: 32,
            locale: 'host-metrics',
          },
          ProcessSettings,
        )
        return () => {
          stopSwitch()
          stopRefresh()
          stopProcess()
        }
      })
    }

    return { inject, apply }
  },
})
