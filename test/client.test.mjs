/**
 * Contract tests for the client module: classic `window.__ModuleLoader__.load`
 * format, the three slot seats (session header utilities, blank-home frame,
 * Settings → General switch), the scoped stylesheet, and the display switch
 * that hides the pill without hiding the way back on.
 */

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')

const VISIBILITY_KEY = 'dsh.host-metrics.visible'

/** A localStorage stand-in tallied per sandbox. */
function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem(key) {
      return data.has(key) ? data.get(key) : null
    },
    setItem(key, value) {
      data.set(key, String(value))
    },
    removeItem(key) {
      data.delete(key)
    },
  }
}

function loadClient({ stored, prefs, existingStyle } = {}) {
  let entry = null
  const style = {
    dataset: {},
    textContent: '',
  }
  const head = { children: [], appendChild(node) { this.children.push(node) } }
  const document = {
    head,
    hidden: false,
    baseURI: 'http://127.0.0.1:3080/',
    querySelector() { return existingStyle ? style : null },
    createElement(tag) {
      assert.equal(tag, 'style')
      return style
    },
    addEventListener() {},
    removeEventListener() {},
  }
  const localStorage = fakeStorage({
    ...(stored === undefined ? {} : { [VISIBILITY_KEY]: stored }),
    ...(prefs ?? {}),
  })
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(value) { entry = value },
      },
    },
    document,
    localStorage,
    navigator: { language: 'en', languages: ['en'] },
    URL,
    console,
    setTimeout,
    clearTimeout,
    queueMicrotask,
  }

  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  assert.ok(entry, 'client calls window.__ModuleLoader__.load')
  return { entry, style, head, localStorage }
}

/**
 * Minimal hooks runtime: components render once, effects are recorded but not
 * run, and state slots persist so a render can be repeated.
 */
function fakeReact() {
  const cells = []
  let cursor = 0
  const allocate = () => {
    const index = cursor++
    if (cells[index] === undefined) cells[index] = { filled: false }
    return cells[index]
  }
  return {
    cells,
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) {
      // React drops nullish children, so the tree matches what a renderer sees.
      return { type, props: props ?? {}, children: children.flat().filter(child => child != null) }
    },
    useState(initialArg) {
      const slot = allocate()
      if (!slot.filled) {
        // Like React, a function argument is a lazy initializer.
        slot.value = typeof initialArg === 'function' ? initialArg() : initialArg
        slot.filled = true
      }
      return [slot.value, (next) => { slot.value = next }]
    },
    useReducer(_reducer, initial) {
      const slot = allocate()
      if (!slot.filled) {
        slot.value = initial
        slot.filled = true
      }
      return [slot.value, (next) => { slot.value = next }]
    },
    useRef(initial) {
      const slot = allocate()
      if (!slot.filled) {
        slot.value = { current: initial }
        slot.filled = true
      }
      return slot.value
    },
    useEffect() { allocate() },
    useLayoutEffect() { allocate() },
    useCallback(fn) {
      allocate()
      return fn
    },
    /** Render one component from a clean hook cursor. */
    render(component, props) {
      cursor = 0
      return component(props)
    },
  }
}

function expectClass(node, className) {
  assert.equal(typeof node, 'object')
  assert.ok(node, `expected an element with class "${className}"`)
  assert.equal(node.props.className, className)
}

test('client uses the module loader format with an id and factory', () => {
  const { entry } = loadClient()
  assert.equal(entry.id, 'dsh-host-metrics')
  assert.equal(typeof entry.factory, 'function')
})

test('registers the session pill, the blank-home seat and the settings switch', () => {
  const { entry } = loadClient()
  const react = fakeReact()
  const plugin = entry.factory((id) => {
    if (id === 'react') return react
    if (id === 'react-dom') return { createPortal: node => node }
    throw new Error(`unexpected require(${id})`)
  })
  // The module runs in a separate VM realm, so the array has a foreign prototype.
  assert.deepEqual(Array.from(plugin.inject), ['slots', 'locale'])

  const locales = []
  const slots = []
  const injected = []
  const ctx = {
    effect(fn) { return fn() },
    locale: {
      register(id, dictionaries) { locales.push({ id, dictionaries }) },
      bind() { return key => key },
    },
    slots: {
      inject(name, callback) {
        injected.push(name)
        callback()
      },
      register(meta, component) {
        slots.push({ meta, component })
        return () => {}
      },
    },
  }

  plugin.apply(ctx)
  assert.deepEqual(injected, [
    'conversation.session.header.utilities',
    'conversation.hero.frame',
    'settings.general.group',
    'settings.general.group.host-metrics.item',
  ])
  assert.equal(locales.length, 1)
  assert.equal(locales[0].id, 'host-metrics')
  for (const locale of ['en', 'zh']) {
    const dictionary = locales[0].dictionaries[locale]
    assert.ok(dictionary.cpu, `${locale} keeps the pill copy`)
    assert.ok(dictionary.settingTitle, `${locale} names the display switch`)
    assert.match(dictionary.settingDescription, /设置|Settings/, `${locale} names the way back on`)
    assert.match(dictionary.pillLabelWorst, /\{worst\}/, `${locale} names the worst metric first`)
    assert.match(dictionary.pillLabelWorst, /\{rest\}/, `${locale} keeps the remaining metrics`)
    assert.ok(dictionary.pressureLead, `${locale} labels the pressure strip`)
    assert.ok(dictionary.freeLeft.includes('{free}'), `${locale} formats free disk space`)
    assert.match(dictionary.topProcesses, /\{n\}/, `${locale} labels the ranking with its row count`)
    assert.match(dictionary.topCpu, /CPU/, `${locale} labels the CPU column`)
    assert.ok(dictionary.topSampling, `${locale} narrates the first scan`)
    assert.ok(dictionary.topEmpty, `${locale} covers an idle ranking`)
    assert.ok(dictionary.settingProcessTitle, `${locale} labels the ranking settings row`)
    assert.ok(dictionary.settingRowsLabel, `${locale} labels the row-count select`)
    assert.ok(dictionary.settingRefreshTitle, `${locale} labels the shared refresh row`)
    assert.ok(dictionary.settingRefreshDescription, `${locale} explains the shared refresh row`)
    assert.match(dictionary.settingFollowHostSeconds, /\{n\}/, `${locale} shows the Host interval in seconds`)
    assert.match(dictionary.coresLimit, /\{n\}/, `${locale} labels a cgroup CPU capacity`)
    assert.match(dictionary.hostCores, /\{n\}/, `${locale} labels the host CPU count`)
    assert.ok(dictionary.loadHost, `${locale} distinguishes host load from a cgroup CPU reading`)
    assert.ok(dictionary.rowsOption.includes('{n}'), `${locale} formats a row count`)
    assert.ok(dictionary.secondsOption.includes('{n}'), `${locale} formats a refresh interval`)
  }

  assert.equal(slots.length, 6)
  // Meta objects come from another VM realm, so compare their plain data.
  assert.deepEqual(
    JSON.parse(JSON.stringify(slots.map(slot => slot.meta))),
    [
      {
        name: 'conversation.session.header.utilities',
        id: 'host-metrics',
        order: 10,
        locale: 'host-metrics',
      },
      {
        name: 'conversation.hero.frame',
        id: 'host-metrics-hero',
        order: 20,
        locale: 'host-metrics',
      },
      {
        name: 'settings.general.group',
        id: 'host-metrics',
        order: 15,
        locale: 'host-metrics',
        children: {
          'settings.general.group.host-metrics.item': { kind: 'list', scope: 'root' },
        },
      },
      {
        name: 'settings.general.group.host-metrics.item',
        id: 'host-metrics',
        order: 30,
        locale: 'host-metrics',
      },
      {
        name: 'settings.general.group.host-metrics.item',
        id: 'host-metrics-refresh',
        order: 31,
        locale: 'host-metrics',
      },
      {
        name: 'settings.general.group.host-metrics.item',
        id: 'host-metrics-process',
        order: 32,
        locale: 'host-metrics',
      },
    ],
  )
  for (const slot of slots) assert.equal(typeof slot.component, 'function')
})

test('installs exactly one scoped style element covering every seat', () => {
  const { entry, style, head } = loadClient()
  entry.factory(id => (id === 'react' ? fakeReact() : { createPortal: node => node }))
  assert.equal(head.children.length, 1)
  assert.equal(style.dataset.plugin, 'dsh-host-metrics')
  assert.equal(style.dataset.pluginCss, 'dsh-host-metrics/style')
  assert.match(style.textContent, /\.dsh-hm-pill/)
  assert.match(style.textContent, /\.dsh-hm-hero-seat/)
  assert.match(style.textContent, /\.dsh-hm-switch\[aria-checked="true"\]/)
  assert.match(style.textContent, /\.dsh-hm-pressure/)
  assert.match(style.textContent, /\.dsh-hm-pressure\.dsh-hm-tone-danger/)
  assert.match(style.textContent, /\.dsh-hm-disk-key/)
  assert.match(style.textContent, /\.dsh-hm-proc-name/)
  assert.match(style.textContent, /\.dsh-hm-dial-arc/)
  assert.match(style.textContent, /width:380px/)
})

test('dial footers share one unit and the load status follows the tone bands', () => {
  const start = source.indexOf('function fmtBytes')
  const end = source.indexOf('function ageSeconds')
  const { fmtPair, loadStatus } = new Function(
    `${source.slice(start, end)}\nreturn { fmtPair, loadStatus }`,
  )()

  assert.equal(fmtPair(1.5 * 1024 ** 3, 16 * 1024 ** 3), '1.5 / 16 GB')
  assert.equal(fmtPair(512 * 1024 ** 2, 1 * 1024 ** 3), '512 MB / 1 GB')
  assert.equal(fmtPair(NaN, 1), '—')

  const t = key => key
  assert.equal(loadStatus(t, 24), 'loadCalm')
  assert.equal(loadStatus(t, 80), 'loadBusy')
  assert.equal(loadStatus(t, 95), 'loadHeavy')
  assert.equal(loadStatus(t, null), 'missing')
})

test('the pill tone and worst-first helpers include disk', () => {
  // Evaluate the shipped helper text itself: the bug this guards against was
  // a disk reading that never reached the combined tone.
  const start = source.indexOf('function toneFor')
  const end = source.indexOf('function errorText')
  assert.ok(start > 0 && end > start, 'helper block is where the test expects it')
  const helpers = new Function(
    `${source.slice(start, end)}\nreturn { metricSnapshot, worstMetric, combinedTone, metricLabel, diskName }`,
  )()

  assert.equal(helpers.combinedTone(10, 20, 95, false), 'danger')
  assert.equal(helpers.combinedTone(10, 20, 80, false), 'warn')
  assert.equal(helpers.combinedTone(10, 20, 60, false), 'ok')
  assert.equal(helpers.combinedTone(10, 20, 60, true), 'warn', 'stale data still warns')

  const worst = values => helpers.worstMetric(helpers.metricSnapshot(...values))
  assert.equal(worst([10, 20, 95]).key, 'disk', 'a hot disk outranks healthy CPU/memory')
  assert.equal(worst([92, 96, 60]).key, 'memory', 'inside one band the higher percentage wins')
  assert.equal(worst([90, 89, 60]).key, 'cpu', 'danger outranks warning regardless of order')
  assert.equal(worst([null, null, null]), null, 'missing readings are never the worst')

  const t = key => key
  assert.equal(helpers.diskName(t, { volume: 'D:' }), 'disk D:')
  assert.equal(helpers.diskName(t, { volume: '  D:  ' }), 'disk D:')
  assert.equal(helpers.diskName(t, {}), 'disk', 'older Hosts without a volume still render')
  assert.equal(helpers.diskName(t, null), 'disk')
  assert.equal(helpers.metricLabel(t, { key: 'disk', labelKey: 'disk', volume: 'D:' }), 'disk D:')
  assert.equal(helpers.metricLabel(t, { key: 'cpu', labelKey: 'cpu' }), 'cpu')
  assert.equal(helpers.metricSnapshot(10, 20, 95, 'D:')[2].volume, 'D:')

  assert.match(source, /combinedTone\(cpuPct, memoryPct, diskPct, Boolean\(stale && data\)\)/)
  assert.match(source, /metricSnapshot\(cpuPct, memoryPct, diskPct, data\?\.disk\?\.volume\)/)
  assert.match(source, /metricLabel\(t, worst\)/)
  assert.match(source, /label: diskLabel/)
  assert.match(source, /dsh-hm-key dsh-hm-disk-key/)
  assert.match(source, /pillLabelWorst/)
  assert.match(source, /showDisk = diskTone === 'warn' \|\| diskTone === 'danger'/)
  assert.match(source, /pressure\.key === 'disk'[\s\S]*freeLeft/)
})

test('the CPU dial uses the effective capacity and cgroup limit wording', () => {
  assert.match(source, /finiteOrNull\(data\.cpu\?\.capacityCores\)/)
  assert.match(source, /data\.cpu\?\.source === 'cgroup'/)
  assert.match(source, /t\('coresLimit', \{ n: cores \}\)/)
  assert.match(source, /t\('coresLimit', \{ n: containerCpuCores \}\)/)
  assert.match(source, /containerParts\.length > 0/)
  assert.match(source, /containerParts\.join\(' · '\)/)
  assert.match(source, /const hostCores =\s*finiteOrNull\(data\.host\?\.cores\)/)
  assert.match(source, /const loadLabel = cpuLimit \? t\('loadHost'\) : t\('load'\)/)
  assert.match(source, /t\('hostCores', \{ n: hostCores \}\)/)
})

test('the settings switch shows the stored state and writes the off value', () => {
  const { entry, localStorage } = loadClient()
  const react = fakeReact()
  const plugin = entry.factory(id => (id === 'react' ? react : { createPortal: node => node }))
  const switchSeat = findSeat(plugin, 'settings.general.group.host-metrics.item')

  const row = react.render(switchSeat.component, {})
  expectClass(row, 'dsh-hm-setting')
  const control = row.children[1]
  expectClass(control, 'dsh-hm-switch')
  assert.equal(control.props.role, 'switch')
  assert.equal(control.props['aria-checked'], 'true')
  assert.equal(localStorage.getItem(VISIBILITY_KEY), null, 'shown is the absence of the key')

  control.props.onClick()
  assert.equal(localStorage.getItem(VISIBILITY_KEY), '0')
})

test('a hidden display drops the pill on both surfaces but keeps the switch', () => {
  const { entry, localStorage } = loadClient({ stored: '0' })
  const react = fakeReact()
  const plugin = entry.factory(id => (id === 'react' ? react : { createPortal: node => node }))

  const pill = react.render(findSeat(plugin, 'conversation.session.header.utilities').component, {})
  assert.equal(pill, null, 'the session header keeps no trigger')

  const frame = react.render(findSeat(plugin, 'conversation.hero.frame').component, {
    hero: true,
    children: { type: 'main', props: {}, children: [] },
  })
  expectClass(frame, 'dsh-hm-hero-layer')
  const seatElement = frame.children[1]
  assert.equal(typeof seatElement.type, 'function', 'the layer keeps the seat slot')
  assert.equal(react.render(seatElement.type, seatElement.props), null,
    'the seat renders nothing while the display is off')

  const row = react.render(findSeat(plugin, 'settings.general.group.host-metrics.item').component, {})
  assert.equal(row.children[1].props['aria-checked'], 'false', 'the way back on stays reachable')
  row.children[1].props.onClick()
  assert.equal(localStorage.getItem(VISIBILITY_KEY), null, 'flipping it back clears the key')
})

test('a shown display seats the pill on the blank home only', () => {
  const { entry } = loadClient()
  const react = fakeReact()
  const plugin = entry.factory(id => (id === 'react' ? react : { createPortal: node => node }))
  const frameSeat = findSeat(plugin, 'conversation.hero.frame')

  const home = react.render(frameSeat.component, {
    hero: true,
    children: { type: 'main', props: {}, children: [] },
  })
  expectClass(home, 'dsh-hm-hero-layer')
  assert.equal(home.children.length, 2, 'content plus the seat')
  const seatElement = home.children[1]
  assert.equal(typeof seatElement.type, 'function', 'the seat is a component')
  const seat = react.render(seatElement.type, seatElement.props)
  expectClass(seat, 'dsh-hm-hero-seat')
  assert.equal(typeof seat.children[0].type, 'function', 'the seat reuses the pill component')

  const session = react.render(frameSeat.component, {
    hero: false,
    children: { type: 'main', props: {}, children: [] },
  })
  assert.equal(session.children.length, 1, 'a session conversation gets its pill from the header')
})

/** Read the component registered on one slot name. */
function findSeat(plugin, slotName) {
  const slots = []
  plugin.apply({
    effect(fn) { return fn() },
    locale: { register() {}, bind() { return key => key } },
    slots: {
      inject(_name, callback) { callback() },
      register(meta, component) {
        slots.push({ meta, component })
        return () => {}
      },
    },
  })
  const seat = slots.find(slot => slot.meta.name === slotName)
  assert.ok(seat, `registered on ${slotName}`)
  return seat
}

/** Read the component registered on one slot name under one entry id. */
function findSeatById(plugin, slotName, id) {
  const slots = []
  plugin.apply({
    effect(fn) { return fn() },
    locale: { register() {}, bind() { return key => key } },
    slots: {
      inject(_name, callback) { callback() },
      register(meta, component) {
        slots.push({ meta, component })
        return () => {}
      },
    },
  })
  const seat = slots.find(slot => slot.meta.name === slotName && slot.meta.id === id)
  assert.ok(seat, `registered on ${slotName} as ${id}`)
  return seat
}

test('the ranking is drawn whenever the Host can rank, sliced to the chosen rows', () => {
  const start = source.indexOf('function topRows')
  const end = source.indexOf('function errorText')
  assert.ok(start > 0 && end > start, 'topRows is where the test expects it')
  const { topRows } = new Function(
    'readStoredRows',
    `${source.slice(start, end)}\nreturn { topRows }`,
  )(() => '5')

  const cpu = [{ pid: 1, name: 'node', cpuPct: 12 }]
  const memory = [{ pid: 2, name: 'chrome', rssBytes: 2048 }]
  const rows = topRows({ top: { scanMs: 2000, cpu, memory }, cpu: { usagePct: 3 }, memory: { usedPct: 4 } }, 5)
  assert.deepEqual(rows.cpu, cpu, 'a cool machine still shows the ranking')
  assert.deepEqual(rows.memory, memory)
  assert.equal(rows.rows, 5)

  assert.equal(topRows({ top: null }, 5), null, 'non-Linux hosts have no policy')
  assert.equal(
    topRows({ top: { scanMs: 2000, cpu: null, memory: null } }, 5).cpu,
    null,
    'the policy alone marks the first scan as pending',
  )

  const many = Array.from({ length: 10 }, (_, index) => ({ pid: index + 1, name: `p${index}` }))
  const wide = { top: { scanMs: 2000, cpu: many, memory: many } }
  assert.equal(topRows(wide).cpu.length, 5, 'five rows by default')
  assert.equal(topRows(wide, 10).cpu.length, 10, 'ten rows when chosen')
})

test('the ranking is requested only from an expanded panel', () => {
  assert.match(source, /store\.topOpen > 0 && topRows\(store\.snapshot\.data\)/)
  assert.match(source, /searchParams\.set\('top', '1'\)/)
  assert.match(source, /searchParams\.set\('n', readStoredRows\(\)\)/)
  assert.match(source, /const procList = procs/)
})

test('the shared poll loop never runs faster than the Host', () => {
  assert.match(source, /function pollDelay\(\)/)
  assert.match(source, /Math\.max\(store\.interval, readPollPref\(\)\)/)
  assert.match(source, /Math\.max\(host, readPollPref\(\)\) \* 3/)
})

test('the ranking row edits the row count', () => {
  const { entry, localStorage } = loadClient({
    prefs: { 'dsh.host-metrics.top-rows': '10' },
  })
  const react = fakeReact()
  const plugin = entry.factory(id => (id === 'react' ? react : { createPortal: node => node }))
  const seat = findSeatById(plugin, 'settings.general.group.host-metrics.item', 'host-metrics-process')

  const row = react.render(seat.component, { snapshot: { data: { top: { scanMs: 5000 } } } })
  expectClass(row, 'dsh-hm-setting')
  assert.equal(row.children.length, 2, 'title and select only')
  const select = row.children[1]
  expectClass(select, 'dsh-hm-select')
  assert.equal(select.props.value, '10', 'stored row count wins over the default')
  assert.equal(select.children.length, 2)

  select.props.onChange({ target: { value: '5' } })
  assert.equal(localStorage.getItem('dsh.host-metrics.top-rows'), '5')
})

test('the refresh row caps the shared poll loop and names the Host value', () => {
  const { entry, localStorage } = loadClient()
  const react = fakeReact()
  const plugin = entry.factory(id => (id === 'react' ? react : { createPortal: node => node }))
  const seat = findSeatById(plugin, 'settings.general.group.host-metrics.item', 'host-metrics-refresh')

  const row = react.render(seat.component, { snapshot: { data: { intervalMs: 5000 } } })
  expectClass(row, 'dsh-hm-setting')
  const select = row.children[1]
  expectClass(select, 'dsh-hm-select')
  assert.equal(select.props.value, '', 'the default follows the Host')
  assert.match(String(select.children[0].children[0]), /5/, 'the Host interval is spelled out')

  select.props.onChange({ target: { value: '30000' } })
  assert.equal(localStorage.getItem('dsh.host-metrics.poll-ms'), '30000')
  select.props.onChange({ target: { value: '' } })
  assert.equal(localStorage.getItem('dsh.host-metrics.poll-ms'), null, 'follow Host clears the key')
})

test('the ranking row defaults to following the Host', () => {
  const { entry } = loadClient()
  const react = fakeReact()
  const plugin = entry.factory(id => (id === 'react' ? react : { createPortal: node => node }))
  const seat = findSeatById(plugin, 'settings.general.group.host-metrics.item', 'host-metrics-process')

  const row = react.render(seat.component, { snapshot: { data: { top: { scanMs: 2000 } } } })
  const select = row.children[1]
  assert.equal(select.props.value, '5')
})

test('the ranking row stays hidden where the Host cannot rank', () => {
  const { entry } = loadClient()
  const react = fakeReact()
  const plugin = entry.factory(id => (id === 'react' ? react : { createPortal: node => node }))
  const seat = findSeatById(plugin, 'settings.general.group.host-metrics.item', 'host-metrics-process')

  assert.equal(react.render(seat.component, { snapshot: { data: { top: null } } }), null)
  assert.equal(react.render(seat.component, { snapshot: null }), null, 'nothing is shown before the first sample')
})

test('a hot reload refreshes the existing style tag instead of adding another', () => {
  const { entry, style, head } = loadClient({ existingStyle: true })
  entry.factory(id => (id === 'react' ? fakeReact() : { createPortal: node => node }))
  assert.equal(head.children.length, 0, 'no duplicate tag is appended')
  assert.match(style.textContent, /\.dsh-hm-pill/)
  assert.match(style.textContent, /\.dsh-hm-setting\{/)
})
