import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { MetricsSampler } from '../src/host/metrics.js'
import { createVmStatParser } from '../src/host/parsers.js'
import { VmStatReader } from '../src/host/vm-stat.js'

const total = 24 * 1024 ** 3
const banner = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)'
const header = 'free active specul inactive throttle wired prgable faults copy 0fill reactive purged file-backed anonymous cmprssed cmprssor dcomprs comprs pageins pageout swapins swapouts tagged tgd-rsdnt tgd-comprssed tag-storage tgs-tags tgs-free tgs-ntag-pgbl tgs-ntag-wired cmprsd-tags tgd-comprs tgd-dcomprs'
// vm_stat -c 3 2 on a 24 GiB Apple M5 Pro.
const rows = [
  '50024 579064 4085 574007 0 186657 37500 43801560 4736885 30423504 571626 147865 427017 730139 278801 118340 59991 373078 1137786 6359 0 0 92701 82193 10508 49152 3110 585 45444 13 1563136 13658 2961',
  '52363 583142 4203 580405 0 173638 42496 24392 4178 14459 0 0 427173 740577 278797 118340 4 0 74 0 0 0 92875 82367 10508 49152 3110 494 45535 13 1563136 0 0',
  '48468 571603 4248 572279 0 197295 32190 27715 4052 22579 5 0 427234 720896 278785 118338 12 0 55 0 0 0 92911 82404 10507 49152 3110 471 45558 13 1562816 0 1',
]

test('M5 Pro interval rows give absolute free and file-backed page counts', () => {
  const parse = createVmStatParser(total)
  assert.equal(parse(banner), undefined)
  assert.equal(parse(header), undefined)
  const samples = rows.map(parse)
  assert.deepEqual(samples.map(m => m.usedPct), [69.7, 69.5, 69.8])
  assert.equal(samples[0].freeBytes, 50024 * 16384)
  assert.equal(samples[0].cachedBytes, 427017 * 16384)
  assert.equal(samples[0].usedBytes, total - (50024 + 427017) * 16384)
  assert.equal(parse(banner.replace('16384', '4096')), undefined)
  parse('  file-backed   extra free')
  assert.equal(parse('  2K  123  400 ').availableBytes, 2400 * 4096)
})

test('bad page sizes, missing columns and impossible counts fail closed', () => {
  const parse = createVmStatParser(total)
  assert.equal(parse(rows[0]), null)
  assert.equal(parse(banner.replace('16384', '0')), null)
  parse(banner)
  assert.equal(parse('free active'), null)
  parse('free file-backed')
  for (const row of ['1', '-2 1', '2 NaN', '1.2 3', '1 2G']) assert.equal(parse(row), null)
  assert.equal(parse('0 0').usedPct, 100)
})

function fixture(t) {
  const children = []
  const reader = new VmStatReader((file, args, options) => {
    const child = Object.assign(new EventEmitter(), {
      file, args, options, stdout: new PassThrough(), exitCode: null, signalCode: null,
      unref() {}, kill: t.mock.fn(),
    })
    children.push(child)
    return child
  })
  t.after(() => reader.stop())
  return { reader, children }
}

test('shared reader handles split chunks, repeated headers, idle exit and restart', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const { reader, children } = fixture(t)
  const pair = [reader.read(total), reader.read(total)]
  assert.equal(children.length, 1)
  const [child] = children
  assert.equal(child.file, '/usr/bin/vm_stat')
  assert.deepEqual(child.args, ['5'])
  assert.equal(child.options.shell, false)
  child.stdout.write(`${banner}\n${header}\n${rows[0].slice(0, 10)}`)
  child.stdout.write(rows[0].slice(10) + '\n')
  assert.deepEqual((await Promise.all(pair)).map(m => m.usedPct), [69.7, 69.7])
  for (let i = 0; i < 7; i++) {
    t.mock.timers.tick(5000)
    child.stdout.write(`${banner}\n${header}\n${rows[1]}\n`)
    if (i === 1) assert.equal((await reader.read(total)).usedPct, 69.5)
  }
  assert.equal(child.kill.mock.callCount(), 0)
  t.mock.timers.tick(5000)
  assert.equal(child.kill.mock.callCount(), 1)
  const next = reader.read(total)
  assert.equal(children.length, 2)
  child.emit('exit', 0)
  children[1].stdout.write(`${banner}\n${header}\n${rows[2]}\n`)
  assert.equal((await next).usedPct, 69.8)
  reader.stop()
  reader.stop()
  assert.equal(children[1].kill.mock.callCount(), 1)
})

test('timeouts, bad output and spawn errors fall back with a retry cooldown', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const { reader, children } = fixture(t)
  const first = reader.read(total)
  t.mock.timers.tick(1000)
  assert.equal(await first, null)
  assert.equal(await reader.read(total), null)
  assert.equal(children.length, 1)
  t.mock.timers.tick(30000)
  const second = reader.read(total)
  children[1].stdout.write('bad data\n')
  assert.equal(await second, null)
  t.mock.timers.tick(30000)
  const third = reader.read(total)
  children[2].emit('error', new Error('ENOENT'))
  assert.equal(await third, null)
  assert.equal(await new VmStatReader(() => { throw new Error('EPERM') }).read(total), null)
})

test('a stalled stream drops its cache even with active requests', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const { reader, children } = fixture(t)
  const first = reader.read(total)
  children[0].stdout.write(`${banner}\n${header}\n${rows[0]}\n`)
  assert.equal((await first).source, 'vm_stat')
  t.mock.timers.tick(10000)
  assert.equal((await reader.read(total)).usedPct, 69.7)
  t.mock.timers.tick(2000)
  assert.equal(reader.current, null)
  assert.equal(children[0].kill.mock.callCount(), 1)
  assert.equal(await reader.read(total), null)
})

test('macOS reads the installed vm_stat without falling back', { skip: process.platform !== 'darwin' }, async t => {
  const sampler = new MetricsSampler({ diskPath: process.cwd(), intervalMs: 2000 })
  t.after(sampler.start())
  await sampler.refresh()
  const { memory } = await sampler.clientResponse()
  assert.equal(memory.source, 'vm_stat')
  assert.equal(memory.usedBytes + memory.freeBytes + memory.cachedBytes, memory.totalBytes)
})

test('sampler uses the latest stream data only while active and retains the OS fallback', async t => {
  const { reader, children } = fixture(t)
  const sampler = new MetricsSampler({ diskPath: process.cwd(), intervalMs: 60000 }, reader)
  t.after(sampler.start())
  const base = await sampler.refresh()
  assert.equal(children.length, 0)
  const request = sampler.clientResponse()
  children[0].stdout.write(`${banner}\nfree file-backed\n1 2\n`)
  const payload = await request
  assert.equal(payload.memory.source, 'vm_stat')
  assert.equal(payload.memory.availableBytes, 3 * 16384)
  assert.equal(payload.memory.swapUsedBytes, base.memory.swapUsedBytes)
  children[0].emit('exit', 1)
  assert.deepEqual((await sampler.clientResponse()).memory, base.memory)
  sampler.stop()
  sampler.start()
  const pending = sampler.clientResponse()
  sampler.stop()
  assert.equal(children[1].kill.mock.callCount(), 1)
  assert.equal((await pending).memory.source, base.memory.source)
  await sampler.clientResponse()
  assert.equal(children.length, 2)
})
