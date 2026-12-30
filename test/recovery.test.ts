import { test, expect } from 'bun:test'
import { mkdtempSync, realpathSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PROGRAM, type Active } from '../program.ts'
import { placeKey } from '../place.ts'
import { here } from '../here.ts'
import { readPlaces, homeOf } from '../record.ts'
import { recoveryTarget, retainedKey, worktreeProject } from '../recovery.ts'
import { freshToken, keptDoors, writeKeptConfig } from '../doorConfig.ts'

const id = '44444444-4444-4444-8444-444444444444'
const place = { epic: null, parts: [], kehikko: { key: 'k1a2b3c4' }, kehikkoName: 'Root' }
const key = placeKey(place)
const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), 'recovery-')))

test('Root assignment accepts a registered checkout without handing a bearer key to a daemon claim', async () => {
  const project = scratch()
  const cwd = join(project, '.claude/worktrees/topic')
  function git(...args: string[]) {
    const result = Bun.spawnSync(['git', ...args], { cwd: project })
    if (result.exitCode) throw new Error(result.stderr.toString())
  }
  git('init', '-q')
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--allow-empty', '-qm', 'start')
  git('worktree', 'add', '--detach', cwd)
  const other = scratch()
  const fake = join(project, '.claude/worktrees/fake')
  mkdirSync(fake)
  expect(worktreeProject(fake, [project])).toBeNull()
  expect(worktreeProject(cwd, [other])).toBeNull()
  const job: Active = { session: id, kind: 'background', called: 'background', handle: 'abc', pid: 12, cwd, startedAt: 1, name: '', status: 'idle' }
  const said = await here(id, '', {
    program: { ...PROGRAM, find: () => ({ file: '/fake', looked: [], usual: [] }),
      supports: async () => ({ ok: true, missing: null, tells: false, lists: true, names: false, configures: true, plugins: false }),
      active: async () => ({ known: true, active: [job] }) },
    knownProjects: () => [other, project], hostHas: async folder => folder === project,
    showingIn: projectPath => [{ projectPath, place, key, onScreen: true, since: 1 }], told: () => {},
  })
  expect(said).toContain('Assigned')
  const read = readPlaces(project)
  if (!read.ok) throw new Error(read.error)
  expect(homeOf(read.value, id)).toBe(key)
  expect(read.value.sessions[id]?.token).toBeUndefined()
  const target = (active: Active[], at = key) => recoveryTarget(read.value, project, at, id, 'abc', active)
  expect(target([{ ...job, pid: 45 }])).toEqual({ folder: cwd })
  expect(target([job], placeKey({ ...place, epic: 'auth' }))).toBeNull()
  for (const change of [{ session: 'other' }, { handle: 'different' }, { cwd: other }, { status: 'busy' as const }]) {
    expect(target([{ ...job, ...change }])).toBeNull()
  }
  expect(target([job, { ...job, session: 'other' }])).toBeNull()
})

test('replacement reads only the recorded conversation key from persistent door URLs', async () => {
  const token = freshToken()
  const dir = scratch()
  const door = { module: 'kehikko', name: 'kehikko', transport: 'http' as const, url: 'http://127.0.0.1:1234/mcp' }
  await writeKeptConfig([{ ...door, url: door.url + '?kehikot-place=' + token }], dir)
  expect(retainedKey(token, keptDoors(dir))).toBe(true)
  expect(retainedKey(freshToken(), keptDoors(dir))).toBe(false)
  expect(retainedKey(token, [door])).toBe(false)
  expect(retainedKey(token, [])).toBe(false)
})

test('ticketed restart hands Root its own config and a new daemon process reattaches with the same key', async () => {
  const { Runs } = await import('../live.ts')
  const projectPath = scratch()
  const configBase = scratch()
  const job: Active = { session: id, kind: 'background', called: 'background', handle: 'abc', pid: 12, cwd: projectPath, startedAt: 1, name: '', status: 'idle' }
  let active = [job]
  let launches = 0
  let config = ''
  let stops = 0
  let mode = 'reject'
  let exitView = () => {}
  const make = () => new Runs({
    configBase, host: null, every: null, watchEvery: null, meterEvery: null, screen: async () => ({ write(_, done) { done?.() }, resize() {}, serialize: () => '', dispose() {} }),
    doors: async ({ token }) => [{ module: 'kehikko', name: 'kehikko', transport: 'http', url: 'http://127.0.0.1:1234/mcp?kehikot-place=' + token }],
    program: { ...PROGRAM, find: () => ({ file: '/fake', looked: [], usual: [] }),
      supports: async () => ({ ok: true, missing: null, tells: false, lists: true, names: false, configures: true, plugins: false, backgrounds: true }),
      active: async () => ({ known: true, active }), settled: async () => id, topOf: async () => null,
      stop: async (_, handle) => {
        stops++
        expect(handle).toBe('abc')
        if (mode === 'reject') return false
        if (mode === 'throw') throw new Error('daemon unavailable')
        if (mode === 'replace') { active = [{ ...job, handle: 'new' }]; return true }
        active = []
        exitView()
        return true
      },
      background: async (_, args) => {
        launches++
        config = args[args.indexOf('--mcp-config') + 1]!
        active = [{ ...job, pid: 77 }]
        return { ok: true, handle: 'abc', active: active[0]! }
      } },
    spawn: () => {
      let exit = () => {}
      return { pid: 0, write() {}, resize() {}, kill() { exit() }, onData() {}, onExit(fn) { exitView = exit = () => fn({ exitCode: 0 }) } }
    },
  })
  const open = (runs: InstanceType<typeof Runs>) => runs.open({ what: 'session', projectPath, session: id, place, cols: 80, rows: 24 },
    { say() {}, output() {}, close() {} })
  const attached = make()
  const first = await open(attached)
  if ('code' in first) throw new Error(first.why)
  expect(first.token).toBeNull()
  expect(await attached.recoverKey(id, projectPath, 'wrong')).not.toBe(true)
  const recover = () => attached.recoverKey(id, projectPath, key)
  const before = JSON.stringify(readPlaces(projectPath))
  const busy = recover()
  first.state = 'working'
  expect(await busy).not.toBe(true)
  first.state = null
  active = [{ ...job, state: 'needs-you' }]
  expect(await recover()).not.toBe(true)
  active = [job]
  const stale = recover()
  const viewer = [...first.looking][0]!
  first.looking.clear()
  expect(await stale).not.toBe(true)
  first.looking.add(viewer)
  expect(stops).toBe(0)
  for (mode of ['reject', 'throw', 'replace']) {
    expect(await recover()).not.toBe(true)
    expect(JSON.stringify(readPlaces(projectPath))).toBe(before)
  }
  expect(stops).toBe(3)
  active = [job]
  mode = 'success'
  const pressed = recover()
  expect(await recover()).not.toBe(true)
  expect(await pressed).toBe(true)
  expect(stops).toBe(4)
  attached.endAll()
  const resumed = make()
  const second = await open(resumed)
  if ('code' in second) throw new Error(second.why)
  expect(second.token).toBeTruthy()
  expect(await Bun.file(config).text()).toContain('kehikot-place=' + second.token)
  resumed.endAll()
  active = [{ ...job, pid: 99 }]
  const replaced = make()
  const third = await open(replaced)
  if ('code' in third) throw new Error(third.why)
  expect(third.token).toBe(second.token)
  expect(launches).toBe(1)
  replaced.endAll()
  for (const jobs of [[{ ...job, cwd: scratch() }], [job, { ...job, pid: 99, handle: 'other' }]]) {
    active = jobs
    const uncertain = make()
    const view = await open(uncertain)
    if (!('code' in view)) {
      expect(view.token).toBeNull()
      expect(view.owned).toBe(false)
    }
    uncertain.endAll()
  }
})
