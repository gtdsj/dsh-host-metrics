import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { createVmStatParser } from './parsers.js'

const INTERVAL_SECONDS = 5
const STALE_MS = 2 * INTERVAL_SECONDS * 1000 + 2000
const IDLE_MS = 30_000
const RETRY_MS = 30_000

/** One child per host sampler, shared by all active GET clients. */
export class VmStatReader {
  #spawn
  #session = null
  #retryAt = 0

  constructor(startProcess = spawn) {
    this.#spawn = startProcess
  }

  get current() {
    return this.#session?.memory ?? null
  }

  async read(totalBytes) {
    if (Date.now() < this.#retryAt) return null
    if (!this.#session) {
      try {
        this.#start(totalBytes)
      } catch {
        this.stop()
        this.#retryAt = Date.now() + RETRY_MS
        return null
      }
    }
    const session = this.#session
    clearTimeout(session.idle)
    session.idle = setTimeout(() => this.stop(), IDLE_MS).unref()
    await session.ready
    return this.#session === session ? session.memory : null
  }

  #start(totalBytes) {
    const child = this.#spawn('/usr/bin/vm_stat', [String(INTERVAL_SECONDS)], {
      stdio: ['ignore', 'pipe', 'ignore'], env: { LC_ALL: 'C' }, shell: false,
    })
    const { promise, resolve } = Promise.withResolvers()
    const session = { child, ready: promise, resolve, memory: null }
    this.#session = session
    const fail = () => {
      if (this.#session !== session) return
      this.stop()
      this.#retryAt = Date.now() + RETRY_MS
    }
    child.on('error', fail)
    child.once('exit', fail)
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
    session.lines = lines
    lines.on('error', fail)
    lines.once('close', fail)
    const parse = createVmStatParser(totalBytes)
    // The first row is immediate. Bound the wait and discard stalled streams.
    session.deadline = setTimeout(fail, 1000)
    lines.on('line', line => {
      if (this.#session !== session) return
      const memory = parse(line)
      if (memory === undefined) return
      if (!memory) return fail()
      if (!session.memory) resolve()
      session.memory = memory
      clearTimeout(session.deadline)
      session.deadline = setTimeout(fail, STALE_MS).unref()
    })
    session.onExit = () => this.stop()
    process.once('exit', session.onExit)
    child.unref()
    child.stdout.unref?.()
  }

  stop() {
    this.#retryAt = 0
    const session = this.#session
    if (!session) return
    this.#session = null
    clearTimeout(session.idle)
    clearTimeout(session.deadline)
    if (session.onExit) process.off('exit', session.onExit)
    session.lines?.close()
    if (!session.memory) session.resolve()
    const { child } = session
    if (child.exitCode === null && child.signalCode === null) child.kill()
  }
}
