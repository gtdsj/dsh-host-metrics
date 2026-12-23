/**
 * Cgroup discovery, ancestor limits, memory selection and CPU accounting:
 * v1/v2 hierarchies, container roots, cpuset restrictions, swap and fallbacks.
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  cgroupChain,
  cgroupCpuPercent,
  cgroupLocations,
  effectiveMemory,
  parseCgroupCpuStat,
  parseCgroupInactiveFile,
  parseCgroupMembership,
  parseCgroupMounts,
  parseCpuListCount,
  resolveCgroupDir,
} from '../src/host/cgroup.js'
import { readCgroup } from '../src/host/metrics.js'

const GiB = 1024 ** 3
const MiB = 1024 ** 2

function fakeRead(files) {
  return async path => (Object.hasOwn(files, path) ? files[path] : null)
}

test('membership reads v2 plus the v1 memory, CPU, cpuacct and cpuset paths', () => {
  assert.deepEqual(parseCgroupMembership('0::/system.slice/dsh-web.service\n'), {
    unified: '/system.slice/dsh-web.service',
    memory: null,
    cpu: null,
    cpuacct: null,
    cpuset: null,
  })
  assert.deepEqual(
    parseCgroupMembership([
      '12:memory:/docker/abc',
      '11:cpu,cpuacct:/docker/abc',
      '10:cpuset:/docker/abc',
      '4:blkio:/docker/abc',
    ].join('\n')),
    {
      unified: null,
      memory: '/docker/abc',
      cpu: '/docker/abc',
      cpuacct: '/docker/abc',
      cpuset: '/docker/abc',
    },
  )
  assert.deepEqual(parseCgroupMembership(''), {
    unified: null,
    memory: null,
    cpu: null,
    cpuacct: null,
    cpuset: null,
  })
  assert.deepEqual(parseCgroupMembership('0::/'), {
    unified: '/',
    memory: null,
    cpu: null,
    cpuacct: null,
    cpuset: null,
  })
})

test('mountinfo keeps the mount point and root for every read controller', () => {
  const text = [
    '35 25 0:30 / /sys/fs/cgroup rw,nosuid,nodev shared:9 - cgroup2 cgroup2 rw,nsdelegate',
    '30 28 0:26 /docker/abc /sys/fs/cgroup/memory rw - cgroup cgroup rw,memory',
    '31 28 0:27 /docker/abc /sys/fs/cgroup/cpu,cpuacct rw - cgroup cgroup rw,cpu,cpuacct',
    '32 28 0:28 / /sys/fs/cgroup/systemd rw - cgroup cgroup rw,xattr,name=systemd',
    '33 28 0:29 /docker/abc /sys/fs/cgroup/cpuset rw - cgroup cgroup rw,cpuset',
  ].join('\n')
  assert.deepEqual(parseCgroupMounts(text), {
    unified: { point: '/sys/fs/cgroup', root: '/' },
    memory: { point: '/sys/fs/cgroup/memory', root: '/docker/abc' },
    cpu: { point: '/sys/fs/cgroup/cpu,cpuacct', root: '/docker/abc' },
    cpuacct: { point: '/sys/fs/cgroup/cpu,cpuacct', root: '/docker/abc' },
    cpuset: { point: '/sys/fs/cgroup/cpuset', root: '/docker/abc' },
  })
  assert.deepEqual(parseCgroupMounts(''), {
    unified: null,
    memory: null,
    cpu: null,
    cpuacct: null,
    cpuset: null,
  })
})

test('cgroup directories follow the mount root and ancestors reach the mount root', () => {
  assert.equal(
    resolveCgroupDir(
      { point: '/sys/fs/cgroup', root: '/' },
      '/system.slice/dsh-web.service',
    ),
    '/sys/fs/cgroup/system.slice/dsh-web.service',
  )
  assert.equal(
    resolveCgroupDir({ point: '/sys/fs/cgroup/memory', root: '/docker/abc' }, '/docker/abc'),
    '/sys/fs/cgroup/memory',
    'a container bind mount already exposes its own cgroup',
  )
  assert.equal(
    resolveCgroupDir({ point: '/sys/fs/cgroup/memory', root: '/docker/abc' }, '/docker/abc/sub'),
    '/sys/fs/cgroup/memory/sub',
  )
  assert.equal(
    resolveCgroupDir({ point: '/sys/fs/cgroup/memory', root: '/docker/abc' }, '/docker/other'),
    null,
  )
  assert.equal(resolveCgroupDir(null, '/'), null)

  assert.deepEqual(
    cgroupChain({ point: '/sys/fs/cgroup', root: '/' }, '/system.slice/dsh-web.service'),
    [
      { dir: '/sys/fs/cgroup/system.slice/dsh-web.service', relative: '/system.slice/dsh-web.service' },
      { dir: '/sys/fs/cgroup/system.slice', relative: '/system.slice' },
      { dir: '/sys/fs/cgroup', relative: '/' },
    ],
  )
  assert.deepEqual(
    cgroupChain({ point: '/sys/fs/cgroup/memory', root: '/docker/abc' }, '/docker/abc/sub'),
    [
      { dir: '/sys/fs/cgroup/memory/sub', relative: '/sub' },
      { dir: '/sys/fs/cgroup/memory', relative: '/' },
    ],
  )
  assert.deepEqual(
    cgroupChain({ point: '/sys/fs/cgroup/memory', root: '/docker/abc' }, '/docker/other'),
    [],
  )
})

test('locations read missing controllers from their conventional roots', () => {
  const membership = parseCgroupMembership([
    '12:memory:/docker/abc',
    '11:cpu,cpuacct:/docker/abc',
  ].join('\n'))
  const mounts = parseCgroupMounts([
    '30 28 0:26 /docker/abc /sys/fs/cgroup/memory rw - cgroup cgroup rw,memory',
    '31 28 0:27 /docker/abc /sys/fs/cgroup/cpu,cpuacct rw - cgroup cgroup rw,cpu,cpuacct',
  ].join('\n'))
  assert.deepEqual(cgroupLocations(membership, mounts), {
    unified: '/sys/fs/cgroup',
    memory: '/sys/fs/cgroup/memory',
    cpu: '/sys/fs/cgroup/cpu,cpuacct',
    cpuacct: '/sys/fs/cgroup/cpu,cpuacct',
    cpuset: '/sys/fs/cgroup/cpuset',
  })
  assert.deepEqual(cgroupLocations({ unified: '/system.slice/dsh-web.service' }, {}), {
    unified: '/sys/fs/cgroup/system.slice/dsh-web.service',
    memory: '/sys/fs/cgroup/memory',
    cpu: '/sys/fs/cgroup/cpu',
    cpuacct: '/sys/fs/cgroup/cpuacct',
    cpuset: '/sys/fs/cgroup/cpuset',
  })
})

test('CPU lists count ranges without accepting malformed ranges', () => {
  assert.equal(parseCpuListCount('0'), 1)
  assert.equal(parseCpuListCount('0-1,4,6-7\n'), 5)
  assert.equal(parseCpuListCount(' 0-3 , 8 '), 5)
  assert.equal(parseCpuListCount(''), null)
  assert.equal(parseCpuListCount(null), null)
  assert.equal(parseCpuListCount('3-2'), null)
  assert.equal(parseCpuListCount('0-x'), null)
})

test('cpu.stat usage is cumulative microseconds', () => {
  assert.equal(parseCgroupCpuStat('usage_usec 123456\nuser_usec 1000\n'), 123456)
  assert.equal(parseCgroupCpuStat('user_usec 1000\n'), null)
  assert.equal(parseCgroupCpuStat('usage_usec nope\n'), null)
  assert.equal(parseCgroupCpuStat(null), null)
})

test('memory.stat prefers the hierarchical v1 inactive count and ignores bad rows', () => {
  assert.equal(parseCgroupInactiveFile('anon 10\ninactive_file 4096\n'), 4096)
  assert.equal(
    parseCgroupInactiveFile('inactive_file 4096\ntotal_inactive_file 8192\n'),
    8192,
  )
  assert.equal(parseCgroupInactiveFile('inactive_file nope\n'), null)
  assert.equal(parseCgroupInactiveFile(null), null)
})

test('CPU percentages use the delta of cumulative usage over effective capacity', () => {
  const previous = { scope: 'v2:/a', usageMicros: 1_000_000, at: 1000 }
  assert.equal(
    cgroupCpuPercent(previous, { scope: 'v2:/a', usageMicros: 2_000_000, capacityCores: 2 }, 2000),
    50,
  )
  assert.equal(
    cgroupCpuPercent(previous, { scope: 'v2:/b', usageMicros: 2_000_000, capacityCores: 2 }, 2000),
    null,
    'a different limiting cgroup needs a new baseline',
  )
  assert.equal(
    cgroupCpuPercent(previous, { scope: 'v2:/a', usageMicros: 500_000, capacityCores: 2 }, 2000),
    null,
    'counter resets are not negative usage',
  )
  assert.equal(cgroupCpuPercent(null, { scope: 'v2:/a', usageMicros: 1, capacityCores: 1 }, 1), null)
  assert.equal(
    cgroupCpuPercent(previous, { scope: 'v2:/a', usageMicros: 2_000_000, capacityCores: 0 }, 2000),
    null,
  )
})

test('a finite cgroup memory limit drives the primary memory reading', () => {
  const host = {
    totalBytes: 16 * GiB,
    usedBytes: 8 * GiB,
    usedPct: 50,
    swapTotalBytes: 4 * GiB,
    swapUsedBytes: GiB,
    swapUsedPct: 25,
    source: 'proc',
  }
  const cgroup = {
    memoryLimitBytes: 2 * GiB,
    memoryUsedBytes: 1.5 * GiB,
    memorySwapLimitBytes: GiB,
    memorySwapUsedBytes: 256 * MiB,
  }
  assert.deepEqual(effectiveMemory(host, cgroup), {
    totalBytes: 2 * GiB,
    freeBytes: 0.5 * GiB,
    availableBytes: 0.5 * GiB,
    usedBytes: 1.5 * GiB,
    usedPct: 75,
    buffersBytes: 0,
    cachedBytes: 0,
    swapTotalBytes: GiB,
    swapFreeBytes: 768 * MiB,
    swapUsedBytes: 256 * MiB,
    swapUsedPct: 25,
    source: 'cgroup',
  })
})

test('cgroup memory falls back to the host reading without a limit or usage', () => {
  const host = { totalBytes: 16 * GiB, usedBytes: 8 * GiB, usedPct: 50, source: 'proc' }
  assert.equal(effectiveMemory(host, null), host)
  assert.equal(effectiveMemory(host, { memoryLimitBytes: 2 * GiB, memoryUsedBytes: null }), host)
  assert.equal(effectiveMemory(host, { memoryLimitBytes: null, memoryUsedBytes: GiB }), host)
})

test('a limit above the host total is capped at the host total', () => {
  const host = { totalBytes: 16 * GiB, usedBytes: 8 * GiB, usedPct: 50, source: 'proc' }
  const memory = effectiveMemory(host, {
    memoryLimitBytes: 64 * GiB,
    memoryUsedBytes: 8 * GiB,
  })
  assert.equal(memory.totalBytes, 16 * GiB)
  assert.equal(memory.usedBytes, 8 * GiB)
  assert.equal(memory.usedPct, 50)
  assert.equal(memory.source, 'cgroup')
})

test('readCgroup resolves limits, usage, swap and CPU under a shared v2 mount', async () => {
  const dir = '/sys/fs/cgroup/system.slice/dsh-web.service'
  const files = {
    '/proc/self/cgroup': '0::/system.slice/dsh-web.service\n',
    '/proc/self/mountinfo': '35 25 0:30 / /sys/fs/cgroup rw - cgroup2 cgroup2 rw,nsdelegate\n',
    [`${dir}/memory.max`]: String(2 * GiB),
    [`${dir}/memory.current`]: String(1.5 * GiB),
    [`${dir}/memory.stat`]: `anon ${GiB}\ninactive_file ${0.5 * GiB}\n`,
    [`${dir}/memory.swap.max`]: String(GiB),
    [`${dir}/memory.swap.current`]: String(256 * MiB),
    [`${dir}/cpu.max`]: '150000 100000\n',
    [`${dir}/cpu.stat`]: 'usage_usec 123456\n',
  }
  assert.deepEqual(await readCgroup(fakeRead(files), 4), {
    cgroup: {
      cpuQuotaCores: 1.5,
      cpuCapacityCores: 1.5,
      memoryLimitBytes: 2 * GiB,
      memoryUsedBytes: GiB,
      memoryUsedPct: 50,
      memorySwapLimitBytes: GiB,
      memorySwapUsedBytes: 256 * MiB,
      source: 'v2',
    },
    cpuUsage: {
      scope: `v2:${dir}`,
      usageMicros: 123456,
      capacityCores: 1.5,
    },
  })
})

test('readCgroup supports a container whose cgroup is the visible v2 root', async () => {
  const files = {
    '/proc/self/cgroup': '0::/\n',
    '/proc/self/mountinfo': '35 25 0:30 / /sys/fs/cgroup rw - cgroup2 cgroup2 rw\n',
    '/sys/fs/cgroup/memory.max': String(512 * MiB),
    '/sys/fs/cgroup/memory.current': String(256 * MiB),
    '/sys/fs/cgroup/memory.stat': 'inactive_file 0\n',
    '/sys/fs/cgroup/cpu.max': '100000 100000\n',
    '/sys/fs/cgroup/cpu.stat': 'usage_usec 999\n',
  }
  const result = await readCgroup(fakeRead(files), 4)
  assert.equal(result.cgroup.memoryLimitBytes, 512 * MiB)
  assert.equal(result.cgroup.memoryUsedBytes, 256 * MiB)
  assert.equal(result.cgroup.memoryUsedPct, 50)
  assert.equal(result.cgroup.cpuQuotaCores, 1)
  assert.equal(result.cgroup.cpuCapacityCores, 1)
  assert.equal(result.cgroup.source, 'v2')
  assert.deepEqual(result.cpuUsage, {
    scope: 'v2:/sys/fs/cgroup',
    usageMicros: 999,
    capacityCores: 1,
  })
})

test('readCgroup reads v1 memory, memsw swap, quota and cpuacct usage', async () => {
  const files = {
    '/proc/self/cgroup': '12:memory:/docker/abc\n11:cpu,cpuacct:/docker/abc\n',
    '/proc/self/mountinfo': [
      '30 28 0:26 /docker/abc /sys/fs/cgroup/memory rw - cgroup cgroup rw,memory',
      '31 28 0:27 /docker/abc /sys/fs/cgroup/cpu,cpuacct rw - cgroup cgroup rw,cpu,cpuacct',
    ].join('\n'),
    '/sys/fs/cgroup/memory/memory.limit_in_bytes': String(GiB),
    '/sys/fs/cgroup/memory/memory.usage_in_bytes': String(0.5 * GiB),
    '/sys/fs/cgroup/memory/memory.stat': 'total_inactive_file 0\n',
    '/sys/fs/cgroup/memory/memory.memsw.limit_in_bytes': String(2 * GiB),
    '/sys/fs/cgroup/memory/memory.memsw.usage_in_bytes': String(0.75 * GiB),
    '/sys/fs/cgroup/cpu,cpuacct/cpu.cfs_quota_us': '200000\n',
    '/sys/fs/cgroup/cpu,cpuacct/cpu.cfs_period_us': '100000\n',
    '/sys/fs/cgroup/cpu,cpuacct/cpuacct.usage': '123456000\n',
  }
  assert.deepEqual(await readCgroup(fakeRead(files), 4), {
    cgroup: {
      cpuQuotaCores: 2,
      cpuCapacityCores: 2,
      memoryLimitBytes: GiB,
      memoryUsedBytes: 0.5 * GiB,
      memoryUsedPct: 50,
      memorySwapLimitBytes: GiB,
      memorySwapUsedBytes: 0.25 * GiB,
      source: 'v1-or-absent',
    },
    cpuUsage: {
      scope: 'v1:/sys/fs/cgroup/cpu,cpuacct',
      usageMicros: 123456,
      capacityCores: 2,
    },
  })
})

test('a finite memory limit on a parent cgroup supplies both limit and usage', async () => {
  const leaf = '/sys/fs/cgroup/system.slice/dsh.service'
  const parent = '/sys/fs/cgroup/system.slice'
  const parentCurrent = Math.round(1.8 * GiB)
  const files = {
    '/proc/self/cgroup': '0::/system.slice/dsh.service\n',
    '/proc/self/mountinfo': '35 25 0:30 / /sys/fs/cgroup rw - cgroup2 cgroup2 rw\n',
    [`${leaf}/memory.max`]: 'max\n',
    [`${leaf}/memory.current`]: String(300 * MiB),
    [`${leaf}/memory.stat`]: 'inactive_file 0\n',
    [`${parent}/memory.max`]: String(2 * GiB),
    [`${parent}/memory.current`]: String(parentCurrent),
    [`${parent}/memory.stat`]: 'inactive_file 0\n',
  }
  const result = await readCgroup(fakeRead(files), 4)
  assert.equal(result.cgroup.memoryLimitBytes, 2 * GiB)
  assert.equal(result.cgroup.memoryUsedBytes, parentCurrent)
  assert.equal(result.cgroup.memoryUsedPct, 90)
  assert.equal(result.cgroup.cpuQuotaCores, null)
  assert.equal(result.cgroup.cpuCapacityCores, null)
  assert.equal(result.cpuUsage, null)
})

test('the tightest memory limit wins; equal limits use the higher cgroup', async () => {
  const leaf = '/sys/fs/cgroup/system.slice/dsh.service'
  const parent = '/sys/fs/cgroup/system.slice'
  const mountinfo = '35 25 0:30 / /sys/fs/cgroup rw - cgroup2 cgroup2 rw\n'
  const membership = '0::/system.slice/dsh.service\n'

  const tightLeaf = await readCgroup(fakeRead({
    '/proc/self/cgroup': membership,
    '/proc/self/mountinfo': mountinfo,
    [`${leaf}/memory.max`]: String(GiB),
    [`${leaf}/memory.current`]: String(800 * MiB),
    [`${leaf}/memory.stat`]: 'inactive_file 0\n',
    [`${parent}/memory.max`]: String(2 * GiB),
    [`${parent}/memory.current`]: String(1.8 * GiB),
    [`${parent}/memory.stat`]: 'inactive_file 0\n',
  }), 4)
  assert.equal(tightLeaf.cgroup.memoryLimitBytes, GiB)
  assert.equal(tightLeaf.cgroup.memoryUsedBytes, 800 * MiB)
  assert.equal(tightLeaf.cgroup.memoryUsedPct, 78.1)

  const tie = await readCgroup(fakeRead({
    '/proc/self/cgroup': membership,
    '/proc/self/mountinfo': mountinfo,
    [`${leaf}/memory.max`]: String(2 * GiB),
    [`${leaf}/memory.current`]: String(800 * MiB),
    [`${leaf}/memory.stat`]: 'inactive_file 0\n',
    [`${parent}/memory.max`]: String(2 * GiB),
    [`${parent}/memory.current`]: String(Math.round(1.8 * GiB)),
    [`${parent}/memory.stat`]: 'inactive_file 0\n',
  }), 4)
  assert.equal(tie.cgroup.memoryLimitBytes, 2 * GiB)
  assert.equal(tie.cgroup.memoryUsedBytes, Math.round(1.8 * GiB))
  assert.equal(tie.cgroup.memoryUsedPct, 90)
})

test('a parent CPU quota is used with the parent cpu.stat usage', async () => {
  const leaf = '/sys/fs/cgroup/system.slice/dsh.service'
  const parent = '/sys/fs/cgroup/system.slice'
  const files = {
    '/proc/self/cgroup': '0::/system.slice/dsh.service\n',
    '/proc/self/mountinfo': '35 25 0:30 / /sys/fs/cgroup rw - cgroup2 cgroup2 rw\n',
    [`${leaf}/cpu.max`]: 'max 100000\n',
    [`${leaf}/cpu.stat`]: 'usage_usec 2000000\n',
    [`${parent}/cpu.max`]: '200000 100000\n',
    [`${parent}/cpu.stat`]: 'usage_usec 5000000\n',
  }
  const result = await readCgroup(fakeRead(files), 4)
  assert.equal(result.cgroup.cpuQuotaCores, 2)
  assert.equal(result.cgroup.cpuCapacityCores, 2)
  assert.equal(result.cgroup.memoryLimitBytes, null)
  assert.deepEqual(result.cpuUsage, {
    scope: `v2:${parent}`,
    usageMicros: 5000000,
    capacityCores: 2,
  })
})

test('a cpuset restriction switches CPU to the cgroup even without a quota', async () => {
  const leaf = '/sys/fs/cgroup/system.slice/dsh.service'
  const parent = '/sys/fs/cgroup/system.slice'
  const files = {
    '/proc/self/cgroup': '0::/system.slice/dsh.service\n',
    '/proc/self/mountinfo': '35 25 0:30 / /sys/fs/cgroup rw - cgroup2 cgroup2 rw\n',
    [`${leaf}/cpuset.cpus.effective`]: '0-1\n',
    [`${parent}/cpuset.cpus.effective`]: '0-3\n',
    [`${leaf}/cpu.stat`]: 'usage_usec 100000\n',
  }
  const result = await readCgroup(fakeRead(files), 4)
  assert.equal(result.cgroup.cpuQuotaCores, null)
  assert.equal(result.cgroup.cpuCapacityCores, 2)
  assert.deepEqual(result.cpuUsage, {
    scope: `v2:${leaf}`,
    usageMicros: 100000,
    capacityCores: 2,
  })

  const unrestricted = await readCgroup(fakeRead({
    '/proc/self/cgroup': '0::/system.slice/dsh.service\n',
    '/proc/self/mountinfo': '35 25 0:30 / /sys/fs/cgroup rw - cgroup2 cgroup2 rw\n',
    [`${leaf}/cpuset.cpus.effective`]: '0-3\n',
    [`${parent}/cpuset.cpus.effective`]: '0-3\n',
  }), 4)
  assert.equal(unrestricted, null)
})

test('the tighter of CPU quota and cpuset wins', async () => {
  const leaf = '/sys/fs/cgroup/system.slice/dsh.service'
  const parent = '/sys/fs/cgroup/system.slice'
  const files = {
    '/proc/self/cgroup': '0::/system.slice/dsh.service\n',
    '/proc/self/mountinfo': '35 25 0:30 / /sys/fs/cgroup rw - cgroup2 cgroup2 rw\n',
    [`${leaf}/cpu.max`]: 'max 100000\n',
    [`${leaf}/cpuset.cpus.effective`]: '0-1\n',
    [`${leaf}/cpu.stat`]: 'usage_usec 100000\n',
    [`${parent}/cpu.max`]: '400000 100000\n',
    [`${parent}/cpu.stat`]: 'usage_usec 900000\n',
  }
  const result = await readCgroup(fakeRead(files), 4)
  assert.equal(result.cgroup.cpuQuotaCores, 4)
  assert.equal(result.cgroup.cpuCapacityCores, 2)
  assert.equal(result.cpuUsage.scope, `v2:${leaf}`, 'the cpuset cgroup owns the tighter limit')
})

test('a CPU limit without a readable usage counter still reports its capacity', async () => {
  const files = {
    '/proc/self/cgroup': '0::/\n',
    '/proc/self/mountinfo': '35 25 0:30 / /sys/fs/cgroup rw - cgroup2 cgroup2 rw\n',
    '/sys/fs/cgroup/cpu.max': '100000 100000\n',
  }
  const result = await readCgroup(fakeRead(files), 4)
  assert.equal(result.cgroup.cpuQuotaCores, 1)
  assert.equal(result.cgroup.cpuCapacityCores, 1)
  assert.equal(result.cpuUsage, null)
  assert.equal(result.cgroup.memoryLimitBytes, null)
})

test('readCgroup returns null when no finite cgroup limit is readable', async () => {
  const files = {
    '/proc/self/cgroup': '0::/\n',
    '/proc/self/mountinfo': '35 25 0:30 / /sys/fs/cgroup rw - cgroup2 cgroup2 rw\n',
  }
  assert.equal(await readCgroup(fakeRead(files)), null)
})
