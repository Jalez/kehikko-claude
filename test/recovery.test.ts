import { test, expect } from 'bun:test'
import { mkdtempSync, realpathSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PROGRAM, type Active } from '../program.ts'
import { placeKey } from '../place.ts'
import { here } from '../here.ts'
import { assign, readPlaces, homeOf } from '../record.ts'
import { change } from '../recordStorage.ts'
import { recoveryTarget, retainedKey, worktreeProject } from '../recovery.ts'
import { configDirOf, freshToken, keptDoors, writeKeptConfig } from '../doorConfig.ts'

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

test.each(['competing attachment', 'refile during launch', 'ended copy', 'uncertain acknowledgement', 'definite refusal'])(
  'a refused background handoff never launches a second copy before the transcript catches up (%s)',
  async (scenario) => {
    const { Runs } = await import('../live.ts')
    const projectPath = scratch()
    const destination = '55555555-5555-4555-8555-555555555555'
    const beside = '66666666-6666-4666-8666-666666666666'
    const otherPlace = { ...place, epic: 'other' }
    const otherKey = placeKey(otherPlace)
    const job: Active = { session: destination, kind: 'background', called: 'background', handle: 'abc', pid: 12, cwd: projectPath, startedAt: 1, name: '', status: 'idle' }
    const placed = assign(projectPath, place, id)
    if (!placed.ok) throw new Error(placed.error)
    const attached = change(projectPath, record => {
      const entry = record.places[key]!
      delete entry.own
      delete entry.current
      entry.sessions.push(beside)
      record.sessions[beside] = { added: new Date().toISOString(), label: '', lastActive: null }
    }, true)
    if (!attached.ok) throw new Error(attached.error)
    let active: Active[] = []
    let marker = false
    let launches = 0
    let stops = 0
    const views: string[][] = []
    const configBase = scratch()
    const make = () => new Runs({
      configBase, host: null, every: null, watchEvery: null, meterEvery: null,
      screen: async () => ({ write(_, done) { done?.() }, resize() {}, serialize: () => '', dispose() {} }),
      program: { ...PROGRAM,
        find: () => ({ file: '/fake', looked: [], usual: [] }),
        supports: async () => ({ ok: true, missing: null, tells: false, lists: true, names: false, configures: false, plugins: false, backgrounds: true }),
        active: async () => ({ known: true, active }),
        settled: async (_, session) => session === id || (marker && session === destination) ? session : null,
        sessions: async () => marker ? [
          { id, label: '', lastActive: 2, next: [destination] },
          { id: destination, label: '', lastActive: 1 },
        ] : [],
        topOf: async () => null,
        stop: async () => { stops++; return true },
        background: async () => {
          launches++
          if (scenario === 'uncertain acknowledgement') {
            active = [job]
            return { ok: false, unsure: true, why: 'timed out' }
          }
          if (scenario === 'definite refusal' && launches === 1) return { ok: false, why: 'Workspace not trusted' }
          if (scenario !== 'refile during launch') {
            const reserved = change(projectPath, record => {
              record.starting = { [key]: { boot: 'test', handle: 'other-start' } }
            }, true)
            if (!reserved.ok) throw new Error(reserved.error)
          }
          if (scenario === 'refile during launch' && launches === 1) {
            const moved = assign(projectPath, otherPlace, id, { leaving: key })
            if (!moved.ok) throw new Error(moved.error)
          }
          active = [job]
          return { ok: true, handle: 'abc', active: job }
        },
      },
      spawn: (_, args) => {
        views.push(args)
        return { pid: 0, write() {}, resize() {}, kill() {}, onData() {}, onExit() {} }
      },
    })
    let runs = make()
    const open = () => runs.open({ what: 'session', projectPath, session: id, place, cols: 80, rows: 24 },
      { say() {}, output() {}, close() {} })
    try {
      const first = await open()
      runs.endAll()
      runs = make()
      if (scenario === 'uncertain acknowledgement') {
        expect('code' in first && first.why).toContain('may already have started')
        const retry = await open()
        expect('code' in retry && retry.why).toContain('Manage conversations')
        expect(launches).toBe(1)
        expect(views).toEqual([])
        expect(stops).toBe(0)
        marker = true
        const picked = await runs.open({
          what: 'session', projectPath, session: destination, place: otherPlace, cols: 80, rows: 24,
        }, { say() {}, output() {}, close() {} })
        if ('code' in picked) throw new Error(picked.why)
        expect(picked.settled).toBe(destination)
        expect(picked.owned).toBe(false)
        expect(picked.token).toBeNull()
        expect(launches).toBe(1)
        return
      }
      if (scenario === 'definite refusal') {
        expect('code' in first).toBe(false)
        expect(views).toHaveLength(1)
        const retry = await open()
        expect('code' in retry && retry.why).toContain('more than one')
        expect(launches).toBe(2)
        return
      }
      expect('code' in first && first.why).toContain('more than one')
      if (scenario === 'refile during launch') {
        const moved = readPlaces(projectPath)
        if (!moved.ok) throw new Error(moved.error)
        expect(moved.value.places[otherKey]!.sessions).toEqual([id])
        expect(homeOf(moved.value, id)).toBe(otherKey)
        expect(moved.value.sessions[destination]).toBeUndefined()
        const restored = change(projectPath, record => {
          record.places[otherKey]!.sessions = []
          record.places[key]!.sessions = [id, beside]
          record.sessions[id]!.home = key
          record.starting = { [key]: { boot: 'test', handle: 'other-start' } }
        }, true)
        if (!restored.ok) throw new Error(restored.error)
      }
      const retry = await open()
      expect('code' in retry).toBe(true)
      expect(launches).toBe(1)
      expect(stops).toBe(0)
      expect(views).toEqual([])
      const cleared = change(projectPath, record => {
        delete record.starting
        record.places[key]!.sessions = [id]
        record.sessions[beside]!.detached = new Date().toISOString()
      }, true)
      if (!cleared.ok) throw new Error(cleared.error)
      for (const jobs of [
        [],
        [{ ...job, handle: 'other' }],
        [{ ...job, session: beside }],
        [{ ...job, cwd: scratch() }],
        [{ ...job, pid: 40 }],
        [job, { ...job, handle: 'other' }],
      ]) {
        active = jobs
        const refused = await open()
        expect('code' in refused && refused.why).toContain('Manage conversations')
        expect(readPlaces(projectPath)).toEqual(cleared)
      }
      if (scenario === 'ended copy') {
        marker = true
        active = []
        const ended = await open()
        expect('code' in ended && ended.why).toContain('background copy ended')
        expect(views).toEqual([])
      } else {
        active = [job]
        const joined = await open()
        if ('code' in joined) throw new Error(joined.why)
        expect(joined.settled).toBe(destination)
        expect(joined.owned).toBe(true)
        expect(joined.token).toBe(cleared.value.sessions[id]!.token ?? null)
        expect(views).toEqual([PROGRAM.attach(job.handle!)])
      }
      expect(launches).toBe(1)
      expect(stops).toBe(0)
      const after = readPlaces(projectPath)
      if (!after.ok) throw new Error(after.error)
      expect(after.value.places[key]!.sessions).toEqual([destination])
      expect(after.value.sessions[beside]).toEqual(cleared.value.sessions[beside])
      const journal = join(configDirOf(configBase), 'handoffs')
      expect(readdirSync(journal).map(file => readFileSync(join(journal, file), 'utf8'))).toEqual([''])
    } finally {
      runs.endAll()
    }
  },
)
