/**
 * Contract test for the client module: it must use the classic
 * `window.__ModuleLoader__.load` format, register on the session-header
 * utilities slot, and install its own scoped CSS.
 */

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')

function loadClient() {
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
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(value) { entry = value },
      },
    },
    document,
    navigator: { language: 'en', languages: ['en'] },
    URL,
    console,
    setTimeout,
    clearTimeout,
    queueMicrotask,
  }

  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  assert.ok(entry, 'client calls window.__ModuleLoader__.load')
  return { entry, style, head }
}

test('client uses the module loader format with an id and factory', () => {
  const { entry } = loadClient()
  assert.equal(entry.id, 'dsh-host-metrics')
  assert.equal(typeof entry.factory, 'function')
})

test('factory injects slots and locale and registers on the utilities slot', () => {
  const { entry } = loadClient()
  const require = (id) => {
    if (id === 'react') return { createElement: () => null }
    if (id === 'react-dom') return { createPortal: () => null }
    throw new Error(`unexpected require(${id})`)
  }
  const plugin = entry.factory(require)
  // The module runs in a separate VM realm, so the array has a foreign prototype.
  assert.deepEqual(Array.from(plugin.inject), ['slots', 'locale'])

  const locales = []
  const slots = []
  const ctx = {
    effect(fn) { return fn() },
    locale: { register(id, dictionaries) { locales.push({ id, dictionaries }) } },
    slots: {
      inject(name, callback) {
        assert.equal(name, 'conversation.session.header.utilities')
        callback()
      },
      register(meta, component) {
        slots.push({ meta, component })
        return () => {}
      },
    },
  }

  plugin.apply(ctx)
  assert.equal(locales.length, 1)
  assert.equal(locales[0].id, 'host-metrics')
  assert.ok(locales[0].dictionaries.en.cpu)
  assert.ok(locales[0].dictionaries.zh.cpu)
  assert.equal(slots.length, 1)
  assert.equal(slots[0].meta.name, 'conversation.session.header.utilities')
  assert.equal(slots[0].meta.id, 'host-metrics')
  assert.equal(slots[0].meta.order, 10)
  assert.equal(slots[0].meta.locale, 'host-metrics')
  assert.equal(typeof slots[0].component, 'function')
})

test('installs exactly one scoped style element', () => {
  const { entry, style, head } = loadClient()
  entry.factory((id) => (id === 'react'
    ? { createElement: () => null }
    : { createPortal: () => null }))
  assert.equal(head.children.length, 1)
  assert.equal(style.dataset.plugin, 'dsh-host-metrics')
  assert.equal(style.dataset.pluginCss, 'dsh-host-metrics/style')
  assert.match(style.textContent, /\.dsh-hm-pill/)
})