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

function loadClient({ stored } = {}) {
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
    querySelector() { return null },
    createElement(tag) {
      assert.equal(tag, 'style')
      return style
    },
    addEventListener() {},
    removeEventListener() {},
  }
  const localStorage = fakeStorage(stored === undefined ? {} : { [VISIBILITY_KEY]: stored })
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
    locale: { register(id, dictionaries) { locales.push({ id, dictionaries }) } },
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
    'settings.general.item',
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
  }

  assert.equal(slots.length, 3)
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
        name: 'settings.general.item',
        id: 'host-metrics',
        order: 30,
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
})

test('the pill tone and worst-first helpers include disk', () => {
  // Evaluate the shipped helper text itself: the bug this guards against was
  // a disk reading that never reached the combined tone.
  const start = source.indexOf('function toneFor')
  const end = source.indexOf('function errorText')
  assert.ok(start > 0 && end > start, 'helper block is where the test expects it')
  const helpers = new Function(
    `${source.slice(start, end)}\nreturn { metricSnapshot, worstMetric, combinedTone }`,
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

  assert.match(source, /combinedTone\(cpuPct, memoryPct, diskPct, Boolean\(stale && data\)\)/)
  assert.match(source, /pillLabelWorst/)
  assert.match(source, /showDisk = diskTone === 'warn' \|\| diskTone === 'danger'/)
  assert.match(source, /pressure\.key === 'disk'[\s\S]*freeLeft/)
})

test('the settings switch shows the stored state and writes the off value', () => {
  const { entry, localStorage } = loadClient()
  const react = fakeReact()
  const plugin = entry.factory(id => (id === 'react' ? react : { createPortal: node => node }))
  const switchSeat = findSeat(plugin, 'settings.general.item')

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

  const row = react.render(findSeat(plugin, 'settings.general.item').component, {})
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
    locale: { register() {} },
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