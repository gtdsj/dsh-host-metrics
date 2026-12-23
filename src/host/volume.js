/**
 * Volume selection helpers.
 *
 * The plugin samples one volume. On Windows its identity is the drive letter;
 * on POSIX it is the mount point, found by walking up until the device id
 * changes. Only the volume identity is sent to the browser, never the full
 * configured path.
 */

import { realpath as fsRealpath, stat as fsStat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'

/**
 * Default path to sample: DSH's data directory when the Host exposes one,
 * otherwise the user's home directory. The path only selects a volume; this
 * module never writes to it.
 * @param env Environment mapping.
 * @param home User home directory.
 * @param cwd Last-resort fallback when no home is available.
 */
export function defaultDiskPath(env = process.env, home = safeHomedir(), cwd = process.cwd()) {
  const configured = typeof env?.DSH_HOME === 'string' ? env.DSH_HOME.trim() : ''
  if (configured !== '') return path.resolve(expandHome(configured, home))
  return path.resolve(home !== '' ? home : cwd)
}

/**
 * Windows volume identity for an already-resolved path: `C:` for a drive,
 * `\\server\share` for a UNC share. Extended-length prefixes are removed
 * first so a realpath result still maps to the same identity.
 * @param value Resolved Windows path.
 * @returns Drive letter or UNC share root.
 */
export function windowsVolumeLabel(value) {
  let resolved = String(value)
  if (resolved.startsWith('\\\\?\\UNC\\')) resolved = `\\\\${resolved.slice(8)}`
  else if (resolved.startsWith('\\\\?\\')) resolved = resolved.slice(4)

  let root = path.win32.parse(resolved).root
  if (root === '') root = path.win32.parse(path.win32.resolve(resolved)).root
  if (/^[a-z]:[\\/]$/i.test(root)) return root.slice(0, 2).toUpperCase()
  return root.replace(/[\\/]+$/, '') || root
}

/**
 * Resolve the identity of the volume that contains `diskPath`.
 * @param diskPath File or directory to inspect.
 * @param options Optional platform and filesystem hooks for tests.
 * @returns Volume identity (`D:` on Windows; a mount root on POSIX).
 */
export async function resolveVolumeLabel(diskPath, options = {}) {
  const platform = options.platform ?? process.platform
  const pathApi = platform === 'win32' ? path.win32 : path.posix
  const realPath = options.realpath ?? fsRealpath
  const statPath = options.stat ?? fsStat

  let resolved
  try {
    resolved = await realPath(diskPath)
  } catch {
    resolved = pathApi.resolve(diskPath)
  }
  if (platform === 'win32') return windowsVolumeLabel(resolved)
  return posixVolumeRoot(resolved, pathApi, statPath)
}

function safeHomedir() {
  try {
    return os.homedir()
  } catch {
    return ''
  }
}

function expandHome(value, home) {
  if (home === '') return value
  if (value === '~') return home
  if (value.startsWith('~/') || value.startsWith('~\\')) return path.join(home, value.slice(2))
  return value
}

async function posixVolumeRoot(resolved, pathApi, statPath) {
  let current = pathApi.normalize(resolved)
  let currentStat
  try {
    currentStat = await statPath(current)
  } catch {
    return pathApi.parse(pathApi.resolve(resolved)).root
  }

  for (;;) {
    const parent = pathApi.dirname(current)
    if (parent === current) return current
    let parentStat
    try {
      parentStat = await statPath(parent)
    } catch {
      return current
    }
    if (parentStat.dev !== currentStat.dev) return current
    current = parent
    currentStat = parentStat
  }
}
