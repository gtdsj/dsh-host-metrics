/**
 * Pure checks for volume selection: the stable default path and the volume
 * identity sent to the client on Windows and POSIX.
 */

import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { defaultDiskPath, resolveVolumeLabel, windowsVolumeLabel } from '../src/host/volume.js'

const home = path.join(os.tmpdir(), 'host-metrics-home')
const cwd = path.join(os.tmpdir(), 'host-metrics-cwd')

test('default disk path prefers DSH_HOME and falls back to home then cwd', () => {
  const relocated = path.join(home, 'data')
  assert.equal(defaultDiskPath({ DSH_HOME: relocated }, home, cwd), path.resolve(relocated))
  assert.equal(defaultDiskPath({ DSH_HOME: `  ${relocated}  ` }, home, cwd), path.resolve(relocated))
  assert.equal(defaultDiskPath({ DSH_HOME: '   ' }, home, cwd), path.resolve(home))
  assert.equal(defaultDiskPath({}, home, cwd), path.resolve(home))
  assert.equal(defaultDiskPath({}, '', cwd), path.resolve(cwd))
})

test('default disk path expands a leading tilde in DSH_HOME', () => {
  assert.equal(defaultDiskPath({ DSH_HOME: '~/relocated' }, home, cwd), path.resolve(path.join(home, 'relocated')))
  assert.equal(defaultDiskPath({ DSH_HOME: '~\\relocated' }, home, cwd), path.resolve(path.join(home, 'relocated')))
  assert.equal(defaultDiskPath({ DSH_HOME: '~' }, home, cwd), path.resolve(home))
})

test('Windows volume labels are drive letters and UNC share roots', () => {
  assert.equal(windowsVolumeLabel('D:\\work\\repo'), 'D:')
  assert.equal(windowsVolumeLabel('c:/work'), 'C:')
  assert.equal(windowsVolumeLabel('\\\\?\\D:\\work'), 'D:')
  assert.equal(windowsVolumeLabel('\\\\server\\share\\work'), '\\\\server\\share')
  assert.equal(windowsVolumeLabel('\\\\?\\UNC\\server\\share\\work'), '\\\\server\\share')
})

test('resolveVolumeLabel uses the Windows drive and POSIX device boundary', async () => {
  assert.equal(
    await resolveVolumeLabel('D:\\work', { platform: 'win32', realpath: async value => value }),
    'D:',
  )

  const devices = { '/': 1, '/home': 2, '/home/me': 2, '/home/me/repo': 2 }
  const stat = async value => {
    if (Object.hasOwn(devices, value)) return { dev: devices[value] }
    throw Object.assign(new Error(`missing ${value}`), { code: 'ENOENT' })
  }
  const realpath = async value => value

  assert.equal(await resolveVolumeLabel('/home/me/repo', { platform: 'linux', stat, realpath }), '/home')
  assert.equal(await resolveVolumeLabel('/', { platform: 'linux', stat, realpath }), '/')

  const singleDevice = { '/': 3, '/srv': 3, '/srv/data': 3 }
  const singleStat = async value => ({ dev: singleDevice[value] ?? 3 })
  assert.equal(
    await resolveVolumeLabel('/srv/data', { platform: 'darwin', stat: singleStat, realpath }),
    '/',
  )

  const linkedDevices = { '/': 1, '/mnt': 1, '/mnt/data': 4, '/mnt/data/repo': 4 }
  const linkedStat = async value => ({ dev: linkedDevices[value] ?? 1 })
  assert.equal(
    await resolveVolumeLabel('/home/me/link', {
      platform: 'linux',
      stat: linkedStat,
      realpath: async () => '/mnt/data/repo',
    }),
    '/mnt/data',
    'a symlink uses the resolved target volume',
  )
})
