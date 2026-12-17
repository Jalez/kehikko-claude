import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { answer } from '../doors.ts'
import { RESUME_LINE, Runs, TICKET, headless, placeName, type Pty, type Run, type Viewer } from '../live.ts'
import { PROGRAM, recordDirs, type Active, type Backgrounded, type Program, type Recorded } from '../program.ts'
import { born, flushRecord, markSession, note, readPlaces, readSettings, rereadRecord, tokenFor, writeSettings, type NamedPlace } from '../record.ts'
import { freshToken } from '../doorConfig.ts'
import { skillDeclarations } from '../skills.ts'
import { placeKey } from '../place.ts'
import { resumeToggle, statusLineToggle } from '../src/view/conversations.ts'
import { SHELL_CUT, AGENT_CUT, FAILED, asked as said, notified, turnEnded, typed } from './transcripts.ts'

/**
 * Conversations that outlive this module, and what a restart cut off anyway.
 *
 * The program is a stand-in, as in live.test.ts, with the background added: `--bg` "starts" a
 * session the stand-in then lists as running in the background, `stop` and `rm` are counted. The
 * transcripts are fixtures in the scratch Claude Code folder (test/setup.ts), in the shapes
 * cutoff.test.ts copies from real ones.
 */

/* Ids of this file's own: the scratch Claude Code folder is shared with the other tests, and a
   transcript is found by its id in any project's folder. */
let A = randomUUID()
let C = randomUUID()
beforeEach(() => {
  A = randomUUID()
  C = randomUUID()
})
const HERE: NamedPlace = { epic: 'thesis', parts: ['methods'], kehikko: { key: '4072c9e5' }, kehikkoName: 'writing' }

const made: string[] = []
const project = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-claude-restart-')))
  made.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

class FakePty implements Pty {
  pid = 0
  killed = false
  private exited: (exit: { exitCode: number }) => void = () => {}
  constructor(readonly file: string, readonly args: string[]) {}
  onData() {}
  onExit(heard: (exit: { exitCode: number }) => void) {
    this.exited = heard
  }
  write() {}
  resize() {}
  kill() {
    if (this.killed) return
    this.killed = true
    this.exited({ exitCode: 129 })
  }
}

class Watcher implements Viewer {
  said: Record<string, unknown>[] = []
  closed: { code: number; reason: string } | null = null
  output() {}
  say(message: Record<string, unknown>) {
    this.said.push(message)
  }
  close(code: number, reason: string) {
    this.closed = { code, reason }
  }
}

const settle = () => new Promise((done) => setTimeout(done, 25))

/** The program's machine: what runs in the background survives every `Runs` (a module process) made over it. */
function machine() {
  const background = new Map<string, Active>()
  const held = new Map<string, Recorded[]>()
  const calls = { bg: [] as string[][], stop: [] as string[], rm: [] as string[] }
  const refuse = { now: '' }
  let minted = 0
  return {
    background,
    held,
    calls,
    refuse,
    records: (projectPath: string, id: string) => held.set(projectPath, [...(held.get(projectPath) ?? []).filter((one) => one.id !== id), { id, label: '', lastActive: Date.now(), next: [] }]),
    /** One process of this module: its own runs, the same machine under it. */
    module(options: { backgrounds?: boolean; grace?: number; plugins?: boolean; configBase?: string; tells?: boolean; now?: () => number } = {}) {
      const ptys: FakePty[] = []
      const logged: string[] = []
      const program: Program = {
        ...PROGRAM,
        find: () => ({ file: '/fake/bin/claude', looked: [], usual: [] }),
        supports: async () => ({ ok: true, missing: null, tells: options.tells ?? false, lists: true, names: false, configures: options.plugins ?? false, plugins: options.plugins ?? false, backgrounds: options.backgrounds ?? true }),
        active: async () => ({ known: true, active: [...background.values()] }),
        settled: async (projectPath, id) => (held.get(projectPath)?.some((one) => one.id === id) ? id : null),
        topOf: async (projectPath, id) => (held.get(projectPath)?.some((one) => one.id === id) ? { id } : null),
        sessions: async (projectPath) => held.get(projectPath) ?? [],
        environment: () => ({ PATH: '/bin' }),
        background: async (_file, args, cwd): Promise<Backgrounded> => {
          calls.bg.push(args)
          if (refuse.now) return { ok: false, why: refuse.now }
          const resume = args[0] === '--resume' ? args[1]! : null
          minted += 1
          const session = resume ?? `${String(minted).padStart(8, '0')}-0000-4000-8000-000000000000`
          const one: Active = { session, kind: 'background', called: 'background', handle: session.slice(0, 8), pid: 9000 + minted, cwd, startedAt: Date.now(), name: '', state: null }
          background.set(session, one)
          return { ok: true, handle: one.handle!, active: one }
        },
        stop: async (_file, handle) => {
          calls.stop.push(handle)
          for (const [id, one] of background) if (one.handle === handle) background.delete(id)
          return true
        },
        remove: async (_file, handle) => {
          calls.rm.push(handle)
          for (const [id, one] of background) if (one.handle === handle) background.delete(id)
          return true
        },
      }
      const runs = new Runs({
        program,
        grace: options.grace ?? 60_000,
        heldWait: 0,
        every: null,
        watchEvery: null,
        log: (line) => logged.push(line),
        ...(options.now ? { now: options.now } : {}),
        ...(options.tells ? { port: () => 9590 } : {}),
        ...(options.configBase ? { configBase: options.configBase, doors: async () => [], place: async () => null } : {}),
        screen: headless,
        spawn: (file, args) => {
          const pty = new FakePty(file, args)
          ptys.push(pty)
          return pty
        },
      })
      return { runs, ptys, logged }
    },
  }
}

const open = (projectPath: string, session: string | null) => ({ what: 'session' as const, projectPath, place: HERE, session, cols: 100, rows: 30 })
const isRun = (opened: unknown): opened is Run => typeof opened === 'object' && opened !== null && 'pty' in opened
const entryOf = (dir: string, id: string) => {
  const read = readPlaces(dir)
  if (!read.ok) throw new Error(read.error)
  return read.value.sessions[id]
}

/** A transcript, where Claude Code keeps the one of session `id` for this project. */
function transcript(dir: string, id: string, rows: string[], at?: number): string {
  const folder = recordDirs(dir)[0]!
  mkdirSync(folder, { recursive: true })
  const file = join(folder, `${id}.jsonl`)
  writeFileSync(file, `${rows.join('\n')}\n`)
  if (at !== undefined) utimesSync(file, at / 1000, at / 1000)
  return file
}

describe('a conversation runs in the background, and the terminal is a view of it', () => {
  test('a new one is started with --bg and attached to; it is this module’s own, not "running elsewhere"', async () => {
    const m = machine()
    const dir = project()
    const one = m.module()
    const viewer = new Watcher()
    const run = await one.runs.open(open(dir, null), viewer)
    expect(isRun(run)).toBe(true)
    expect(m.calls.bg).toEqual([[]])
    expect(one.ptys[0]!.args).toEqual(['attach', '00000001'])
    expect(viewer.said[0]).toMatchObject({ opened: 'new', session: '00000001-0000-4000-8000-000000000000' })
    expect(viewer.said[0]).not.toHaveProperty('background')
    expect((run as Run).owned).toBe(true)
  })

  test('the module stopping ends only the views: the conversation runs on, and the next start attaches to it again', async () => {
    const m = machine()
    const dir = project()
    m.records(dir, A)
    born(dir, HERE, A, null)
    const first = m.module()
    await first.runs.open(open(dir, A), new Watcher())
    /* A recorded conversation not yet run in the background is given its options. */
    expect(m.calls.bg).toEqual([['--resume', A]])
    expect(entryOf(dir, A)?.background).toBe(true)

    first.runs.endAll()
    await settle()
    expect(first.ptys[0]!.killed).toBe(true)
    expect(m.calls.stop).toEqual([])
    expect(m.background.has(A)).toBe(true)

    /* The module again, as after an update: the page opens the conversation, and it is attached to. */
    const second = m.module()
    const viewer = new Watcher()
    const run = await second.runs.open(open(dir, A), viewer)
    expect(m.calls.bg.length).toBe(1)
    expect(second.ptys[0]!.args).toEqual(['attach', A.slice(0, 8)])
    expect((run as Run).owned).toBe(true)
    expect(viewer.said[0]).toMatchObject({ opened: 'resumed', session: A })
    expect(viewer.said[0]).not.toHaveProperty('background')
  })

  test('one this module ran in the background before is woken with no flags: its saved options are its own', async () => {
    const m = machine()
    const dir = project()
    m.records(dir, A)
    born(dir, HERE, A, null)
    const first = m.module()
    await first.runs.open(open(dir, A), new Watcher())
    /* Stopped (by the person, or the computer restarting), then opened again. */
    m.background.clear()
    first.runs.endAll()
    const second = m.module()
    await second.runs.open(open(dir, A), new Watcher())
    expect(m.calls.bg).toEqual([['--resume', A], ['--resume', A]])
  })

  test('a folder not trusted yet, or a copy without --bg: opened in the terminal, as before', async () => {
    const m = machine()
    const dir = project()
    m.refuse.now = 'Workspace not trusted.'
    const one = m.module()
    await one.runs.open(open(dir, null), new Watcher())
    expect(one.ptys[0]!.args[0]).toBe('--session-id')
    expect(one.logged.some((line) => line.includes('Workspace not trusted'))).toBe(true)

    const old = machine()
    const two = old.module({ backgrounds: false })
    await two.runs.open(open(project(), null), new Watcher())
    expect(old.calls.bg).toEqual([])
    expect(two.ptys[0]!.args[0]).toBe('--session-id')
  })

  test('a person’s End stops it; one nobody ever typed into goes with its view', async () => {
    const m = machine()
    const dir = project()
    m.records(dir, A)
    born(dir, HERE, A, null)
    const one = m.module({ grace: 1 })
    await one.runs.open(open(dir, A), new Watcher())
    expect(one.runs.end(A)).toBe(true)
    await settle()
    expect(m.calls.stop).toEqual([A.slice(0, 8)])

    const viewer = new Watcher()
    const run = (await one.runs.open(open(dir, null), viewer)) as Run
    one.runs.detach(run, viewer)
    await new Promise((done) => setTimeout(done, 80))
    expect(m.calls.rm).toEqual(['00000002'])
  })
})

describe('a conversation a restart cut off mid-turn', () => {
  /** A conversation this module holds the process of — the folder refused `--bg`, so it runs in the module's own terminal — seen working, and then the module (and the session with it) went away. */
  const heldAndLost = async (m: ReturnType<typeof machine>, dir: string) => {
    m.records(dir, A)
    born(dir, HERE, A, null, { label: 'tighten the methods' })
    m.refuse.now = 'Workspace not trusted.'
    const first = m.module({ tells: true })
    const run = (await first.runs.open(open(dir, A), new Watcher())) as Run
    expect(run.joined).toBeNull()
    expect(first.runs.heard(run.id, run.secret, 'UserPromptSubmit')).toBe(true)
    expect(entryOf(dir, A)?.working).toBeString()
    m.refuse.now = ''
    return { first, run }
  }

  test('one whose process this module held is woken in the background, told once, and said in the Inbox once', async () => {
    const m = machine()
    const dir = project()
    const { first } = await heldAndLost(m, dir)
    first.runs.endAll()
    await settle()

    const second = m.module()
    second.runs.know(dir)
    await second.runs.recovered(dir)
    expect(m.calls.bg.at(-1)).toEqual(['--resume', A, RESUME_LINE])
    expect(entryOf(dir, A)?.working).toBeUndefined()
    expect(entryOf(dir, A)?.resumed?.at).toBeString()
    const row = second.runs.activity(dir).find((one) => one.id === `resumed:${A}`)
    expect(row).toMatchObject({ state: 'done', label: 'tighten the methods: resumed after Kehikot restarted', place: { epic: 'thesis', parts: ['methods'], kehikko: '4072c9e5' } })

    /* Once per interruption: the next start does not wake it again. */
    m.background.clear()
    const third = m.module()
    third.runs.know(dir)
    await third.runs.recovered(dir)
    expect(m.calls.bg.filter((args) => args.includes(RESUME_LINE)).length).toBe(1)

    /* The person has it on screen: the line goes. */
    await third.runs.open(open(dir, A), new Watcher())
    expect(third.runs.activity(dir).some((one) => one.id === `resumed:${A}`)).toBe(false)
  })

  test('one whose turn ended waiting on its own background work keeps its mark and is woken too (protocol 2.110.0)', async () => {
    const m = machine()
    const dir = project()
    const { first, run } = await heldAndLost(m, dir)
    /* The turn ends with two background tasks still running in its process. */
    expect(first.runs.heard(run.id, run.secret, 'Stop', 2)).toBe(true)
    expect(entryOf(dir, A)?.working).toBeString()
    first.runs.endAll()
    await settle()
    const second = m.module()
    second.runs.know(dir)
    await second.runs.recovered(dir)
    expect(m.calls.bg.at(-1)?.slice(0, 2)).toEqual(['--resume', A])
  })

  test('a turn that ended with nothing running loses its mark: a finished conversation is never woken', async () => {
    const m = machine()
    const dir = project()
    const { first, run } = await heldAndLost(m, dir)
    /* Said done, as a turn ends; a stop with nothing said would be sent back once instead. */
    run.token = run.token ?? 'kp_0123456789abcdef0123'
    first.runs.tellFinished(run.token, 'done', 'methods tightened')
    expect(first.runs.heard(run.id, run.secret, 'Stop', 0, null, { again: true })).toBe(true)
    expect(entryOf(dir, A)?.working).toBeUndefined()
  })

  test('the sentence says why when the host said: an update, with its version (protocol 2.110.0)', async () => {
    const m = machine()
    const dir = project()
    const { first } = await heldAndLost(m, dir)
    first.runs.endAll()
    await settle()
    const was = { reason: process.env.KEHIKOT_RESTART_REASON, version: process.env.KEHIKOT_RESTART_VERSION }
    process.env.KEHIKOT_RESTART_REASON = 'app-update'
    process.env.KEHIKOT_RESTART_VERSION = '0.7.36'
    try {
      const second = m.module()
      second.runs.know(dir)
      await second.runs.recovered(dir)
      expect(m.calls.bg.at(-1)?.[2]).toStartWith('Kehikot restarted to update to 0.7.36 while you were working. Carry on where you left off.')
    } finally {
      if (was.reason === undefined) Reflect.deleteProperty(process.env, 'KEHIKOT_RESTART_REASON')
      else process.env.KEHIKOT_RESTART_REASON = was.reason
      if (was.version === undefined) Reflect.deleteProperty(process.env, 'KEHIKOT_RESTART_VERSION')
      else process.env.KEHIKOT_RESTART_VERSION = was.version
    }
  })

  test('not when the person turned the setting off: the mark goes, nothing is woken', async () => {
    const m = machine()
    const dir = project()
    const { first } = await heldAndLost(m, dir)
    first.runs.endAll()
    await settle()
    writeSettings(dir, { resumeCutOff: false })
    const second = m.module()
    second.runs.know(dir)
    await second.runs.recovered(dir)
    expect(m.calls.bg.filter((args) => args.includes(RESUME_LINE))).toEqual([])
    expect(entryOf(dir, A)?.working).toBeUndefined()
  })

  test('never one the person ended', async () => {
    const m = machine()
    const dir = project()
    const { first } = await heldAndLost(m, dir)
    first.runs.end(A)
    await settle()
    expect(entryOf(dir, A)?.working).toBeUndefined()
    const second = m.module()
    second.runs.know(dir)
    await second.runs.recovered(dir)
    expect(m.calls.bg.filter((args) => args.includes(RESUME_LINE))).toEqual([])
  })

  test('never one run in the background: a restart ends only the view, so no mark is kept, nothing is woken and nothing is said', async () => {
    const m = machine()
    const dir = project()
    m.records(dir, A)
    born(dir, HERE, A, null, { label: 'tighten the methods' })
    const first = m.module()
    await first.runs.open(open(dir, A), new Watcher())
    m.background.get(A)!.state = 'working'
    await first.runs.watch()
    expect(first.runs.activity(dir).find((one) => one.id === A)?.state).toBe('working')
    /* Working, as a view says it: its process is Claude Code's, so no "cut off" mark. */
    expect(entryOf(dir, A)?.working).toBeUndefined()
    first.runs.endAll()
    await settle()

    /* Still running, as after an app update: the view goes, the conversation does not. */
    const second = m.module()
    second.runs.know(dir)
    await second.runs.recovered(dir)
    expect(m.calls.bg.filter((args) => args.includes(RESUME_LINE))).toEqual([])
    expect(second.runs.activity(dir).some((one) => one.id.startsWith('resumed:') || one.id.startsWith('cut-off:'))).toBe(false)

    /* Not even when it is not listed at the moment of asking: it was never this module's to lose. */
    m.background.clear()
    const third = m.module()
    third.runs.know(dir)
    await third.runs.recovered(dir)
    expect(m.calls.bg.filter((args) => args.includes(RESUME_LINE))).toEqual([])
    expect(third.runs.activity(dir).some((one) => one.id.startsWith('resumed:'))).toBe(false)
  })

  test('a "working" mark an older release kept for a background conversation is let go, not taken for a cut-off', async () => {
    const m = machine()
    const dir = project()
    m.records(dir, A)
    born(dir, HERE, A, null)
    markSession(dir, A, (entry) => {
      entry.background = true
      entry.working = new Date().toISOString()
      return true
    })
    const one = m.module()
    one.runs.know(dir)
    await one.runs.recovered(dir)
    expect(m.calls.bg).toEqual([])
    expect(entryOf(dir, A)?.working).toBeUndefined()
    expect(one.runs.activity(dir).some((row) => row.id === `resumed:${A}`)).toBe(false)
  })

  test('a background conversation nobody here views, seen working, keeps no mark', async () => {
    const m = machine()
    const dir = project()
    m.records(dir, C)
    born(dir, HERE, C, null, { label: 'elsewhere' })
    m.background.set(C, { session: C, kind: 'background', called: 'background', handle: C.slice(0, 8), pid: 4242, cwd: dir, startedAt: Date.now(), name: '', state: 'working' })
    const one = m.module()
    one.runs.know(dir)
    await one.runs.recovered(dir)
    await one.runs.watch()
    expect(one.runs.activity(dir).find((row) => row.id === C)?.state).toBe('working')
    expect(entryOf(dir, C)?.working).toBeUndefined()
  })

  test('one recorded before this release is judged by its transcript: a turn under way is woken, an ended one is not', async () => {
    const m = machine()
    const dir = project()
    m.records(dir, A)
    m.records(dir, C)
    born(dir, HERE, A, null)
    born(dir, HERE, C, null)
    const now = Date.now()
    /* Grown a moment ago, and never in the same millisecond: a file's time has fractions, and one after `now` is judged as no past at all. */
    transcript(dir, A, [typed(now - 60_000), said(now - 50_000, 'tool_use')], now - 1_000)
    transcript(dir, C, [typed(now - 60_000), said(now - 50_000, 'end_turn'), turnEnded(now - 49_000)], now - 1_000)
    const one = m.module()
    one.runs.know(dir)
    await one.runs.recovered(dir)
    expect(m.calls.bg).toEqual([['--resume', A, RESUME_LINE]])
  })
})

describe('background work cut off: a quiet line in the Inbox', () => {
  const setUp = (rows: string[]) => {
    const m = machine()
    const dir = project()
    m.records(dir, A)
    born(dir, HERE, A, null, { label: 'tighten the methods' })
    const file = transcript(dir, A, rows)
    return { m, dir, file }
  }
  const now = Date.now()

  test('read on start, so what happened while the module was down is said: label, detail and place', async () => {
    const { m, dir } = setUp([typed(now - 120_000), notified(now - 60_000, 'stopped', SHELL_CUT), notified(now - 59_000, 'stopped', AGENT_CUT.replace(/"/g, '&quot;'))])
    const one = m.module()
    one.runs.know(dir)
    await one.runs.recovered(dir)
    const row = one.runs.activity(dir).find((item) => item.id === `cut-off:${A}`)
    expect(row).toMatchObject({
      state: 'done',
      label: "tighten the methods: 2 background tasks didn't finish before the session ended",
      place: { epic: 'thesis', parts: ['methods'], kehikko: '4072c9e5' },
      since: Date.parse(new Date(now - 59_000).toISOString()),
      project: dir,
    })
    expect(row!.detail).toContain(SHELL_CUT)
    expect(row!.detail).toContain('Background agent "Claude: Inbox alert for interrupted work"')
    /* A quiet line: it asks nothing of the person. */
    expect(row!.question).toBeUndefined()
    expect(one.runs.activity(dir).some((item) => item.state === 'attention')).toBe(false)
  })

  test('a conversation with only the name it was given is called by its own title', async () => {
    const { m, dir } = setUp([typed(now - 120_000), JSON.stringify({ type: 'ai-title', aiTitle: 'Own title' }), notified(now - 60_000, 'stopped', SHELL_CUT)])
    note(dir, A, { label: placeName(dir, HERE) })
    const one = m.module()
    one.runs.know(dir)
    await one.runs.recovered(dir)
    expect(one.runs.activity(dir).find((item) => item.id === `cut-off:${A}`)?.label).toStartWith('Own title: ')
  })

  test('a failed command (a CI watch that ended red) is its agent’s business: never said to the person, nor one an earlier release kept', async () => {
    const { m, dir } = setUp([notified(now - 60_000, 'completed', 'Background command "x" completed (exit code 0)'), notified(now - 50_000, 'failed', FAILED.replace(/"/g, '&quot;'))])
    const one = m.module()
    one.runs.know(dir)
    await one.runs.recovered(dir)
    const alarms = (runs: Runs) => runs.activity(dir).filter((item) => item.state === 'attention' || item.id.startsWith('cut-off:'))
    expect(alarms(one.runs)).toEqual([])
    /* As an update finds it: in the file an earlier release wrote. */
    await flushRecord()
    const file = join(dir, '.kehikot', 'claude', 'places.json')
    const kept = JSON.parse(readFileSync(file, 'utf8'))
    kept.sessions[A].cutOff = { through: now - 50_000, open: [{ at: now - 50_000, kind: 'failed', summary: FAILED, tasks: 1 }] }
    writeFileSync(file, JSON.stringify(kept))
    await rereadRecord(dir)
    const updated = m.module()
    updated.runs.know(dir)
    await updated.runs.recovered(dir)
    expect(alarms(updated.runs)).toEqual([])
  })

  test('only successes: nothing is said', async () => {
    const { m, dir } = setUp([notified(now - 60_000, 'completed', 'Agent "x" finished')])
    const one = m.module()
    one.runs.know(dir)
    await one.runs.recovered(dir)
    expect(one.runs.activity(dir).some((item) => item.id.startsWith('cut-off:'))).toBe(false)
  })

  test('each is said once: read again, or by the next start, it is the same line, not another', async () => {
    const { m, dir, file } = setUp([notified(now - 60_000, 'stopped', SHELL_CUT)])
    const one = m.module()
    one.runs.know(dir)
    await one.runs.recovered(dir)
    const first = one.runs.activity(dir).find((item) => item.id === `cut-off:${A}`)!
    appendFileSync(file, `${said(now - 1000, 'end_turn')}\n`)
    await one.runs.readCutOffs(dir, true)
    const again = m.module()
    again.runs.know(dir)
    await again.runs.recovered(dir)
    const second = again.runs.activity(dir).find((item) => item.id === `cut-off:${A}`)!
    expect(second).toEqual(first)
    expect(entryOf(dir, A)?.cutOff?.open.length).toBe(1)
  })

  /** The conversation asked the person something a minute ago, and is not running here. */
  const asking = (dir: string) => markSession(dir, A, (entry) => ((entry.decision = { at: now - 60_000, text: 'Merge now?', choices: [] }), true))

  test('an answer typed anywhere withdraws the conversation’s question, for good; Kehikot’s own line does not', async () => {
    const { m, dir, file } = setUp([typed(now - 120_000), said(now - 110_000, 'end_turn')])
    asking(dir)
    const one = m.module()
    one.runs.know(dir)
    await one.runs.recovered(dir)
    const shown = (runs = one.runs) => runs.activity(dir).some((item) => item.id === `${A}:decision`)
    expect(shown()).toBe(true)
    appendFileSync(file, `${typed(now - 30_000, '⟦Queue · report #1⟧ passed')}\n`)
    await one.runs.readCutOffs(dir, true)
    expect(shown()).toBe(true)
    appendFileSync(file, `${typed(now - 20_000)}\n`)
    await one.runs.readCutOffs(dir, true)
    expect(shown()).toBe(false)
    expect(entryOf(dir, A)?.decision).toBeUndefined()
    /* Answered while this module was down, with nothing else in its transcript to read it for. */
    asking(dir)
    markSession(dir, A, (entry) => ((entry.cutOff = { through: Date.now() + 60_000, open: [] }), true))
    const again = m.module()
    again.runs.know(dir)
    await again.runs.recovered(dir)
    expect(shown(again.runs)).toBe(false)
    await again.runs.readCutOffs(dir, true)
    expect(entryOf(dir, A)?.decision).toBeUndefined()
  })

  test('a put-away conversation woken in the background: with the person’s answer its question goes, with another’s message it stays', async () => {
    const { m, dir } = setUp([typed(now - 120_000), said(now - 110_000, 'end_turn')])
    asking(dir)
    tokenFor(dir, A, freshToken)
    const one = m.module()
    one.runs.know(dir)
    await one.runs.recovered(dir)
    one.runs.deliverySessions()
    expect(await one.runs.resumeFor(A, '⟦Queue · report #1⟧ passed')).toBe(true)
    expect(one.runs.sessions()[0]!.lined).toBe(true)
    expect(entryOf(dir, A)?.decision).toBeDefined()
    const other = setUp([typed(now - 120_000), said(now - 110_000, 'end_turn')])
    asking(other.dir)
    tokenFor(other.dir, A, freshToken)
    const two = other.m.module()
    two.runs.know(other.dir)
    await two.runs.recovered(other.dir)
    two.runs.deliverySessions()
    expect(await two.runs.resumeFor(A, '⟦Your person via Kehikot · reply⟧ yes')).toBe(true)
    expect(two.runs.sessions()[0]!.lined).toBe(true)
    expect(entryOf(other.dir, A)?.decision).toBeUndefined()
  })

  test('it goes when the person moves the conversation on, and only a NEW one brings it back', async () => {
    const { m, dir, file } = setUp([notified(now - 60_000, 'stopped', SHELL_CUT)])
    const one = m.module()
    one.runs.know(dir)
    await one.runs.recovered(dir)
    expect(one.runs.activity(dir).some((item) => item.id === `cut-off:${A}`)).toBe(true)
    /* The module's own line is not the person moving on. */
    appendFileSync(file, `${typed(now - 30_000, RESUME_LINE)}\n`)
    await one.runs.readCutOffs(dir, true)
    expect(one.runs.activity(dir).some((item) => item.id === `cut-off:${A}`)).toBe(true)
    appendFileSync(file, `${typed(now - 20_000)}\n`)
    await one.runs.readCutOffs(dir, true)
    expect(one.runs.activity(dir).some((item) => item.id === `cut-off:${A}`)).toBe(false)
    /* The old one is never said again. */
    const restarted = m.module()
    restarted.runs.know(dir)
    await restarted.runs.recovered(dir)
    expect(restarted.runs.activity(dir).some((item) => item.id === `cut-off:${A}`)).toBe(false)
    appendFileSync(file, `${notified(now - 10_000, 'stopped', SHELL_CUT)}\n`)
    await restarted.runs.readCutOffs(dir, true)
    const back = restarted.runs.activity(dir).find((item) => item.id === `cut-off:${A}`)
    expect(back?.label).toBe("tighten the methods: 1 background task didn't finish before the session ended")
  })

  test('a conversation that belongs to no place has no line: there is nowhere to send the person', async () => {
    const m = machine()
    const dir = project()
    transcript(dir, A, [notified(now - 60_000, 'stopped', SHELL_CUT)])
    const one = m.module()
    one.runs.know(dir)
    await one.runs.recovered(dir)
    expect(one.runs.activity(dir)).toEqual([])
  })
})

describe('an Inbox line about a conversation ends once the person is in it', () => {
  const now = Date.now()
  const HOUR = 60 * 60_000
  const backgroundWithFailure = (at: number) => {
    const m = machine()
    const dir = project()
    m.records(dir, A)
    born(dir, HERE, A, null, { label: 'tighten the methods' })
    markSession(dir, A, (entry) => {
      entry.background = true
      return true
    })
    const file = transcript(dir, A, [typed(at - 60_000), notified(at, 'stopped', SHELL_CUT)])
    return { m, dir, file }
  }
  const hasCutOff = (runs: Runs, dir: string) => runs.activity(dir).some((row) => row.id === `cut-off:${A}`)

  test('a cut-off line goes at the next start when the conversation has gone to work since: the line a restart left up over a conversation the person kept talking to', async () => {
    const { m, dir } = backgroundWithFailure(now - 3 * HOUR)
    const first = m.module()
    first.runs.know(dir)
    await first.runs.recovered(dir)
    expect(hasCutOff(first.runs, dir)).toBe(true)
    /* Hours later it is working — the person's turn, typed in Claude Code's own view of it, outside this module. */
    markSession(dir, A, (entry) => {
      entry.stated = { state: 'working', since: now - HOUR }
      return true
    })
    const second = m.module()
    second.runs.know(dir)
    await second.runs.recovered(dir)
    expect(hasCutOff(second.runs, dir)).toBe(false)
    expect(entryOf(dir, A)?.cutOff?.open).toEqual([])
  })

  test('not when it went to work within moments of the line: that is the program answering its own notification', async () => {
    const at = now - 3 * HOUR
    const { m, dir } = backgroundWithFailure(at)
    markSession(dir, A, (entry) => {
      entry.stated = { state: 'working', since: Date.parse(new Date(at).toISOString()) + 2000 }
      return true
    })
    const one = m.module()
    one.runs.know(dir)
    await one.runs.recovered(dir)
    expect(hasCutOff(one.runs, dir)).toBe(true)
  })

  test('it goes when the background sweep sees the conversation go to work later', async () => {
    const { m, dir } = backgroundWithFailure(now - 3 * HOUR)
    const one = m.module()
    one.runs.know(dir)
    await one.runs.recovered(dir)
    expect(hasCutOff(one.runs, dir)).toBe(true)
    m.background.set(A, { session: A, kind: 'background', called: 'background', handle: A.slice(0, 8), pid: 4242, cwd: dir, startedAt: Date.now(), name: '', state: 'working' })
    await one.runs.watch()
    await one.runs.readCutOffs(dir, true)
    expect(hasCutOff(one.runs, dir)).toBe(false)
  })

  test('it goes when the person types into the module’s own terminal for it', async () => {
    const { m, dir } = backgroundWithFailure(now - 3 * HOUR)
    const one = m.module()
    one.runs.know(dir)
    await one.runs.recovered(dir)
    const run = (await one.runs.open(open(dir, A), new Watcher())) as Run
    expect(hasCutOff(one.runs, dir)).toBe(true)
    one.runs.type(run, 'y')
    /* Withdrawn from the list at once, and let go in the record when the record is next read. */
    expect(hasCutOff(one.runs, dir)).toBe(false)
    await one.runs.readCutOffs(dir, true)
    expect(entryOf(dir, A)?.cutOff?.open).toEqual([])
  })

  test('every watched project is read on the clock, not only the first one asked', async () => {
    const m = machine()
    const other = project()
    const { dir, file } = backgroundWithFailure(now - 3 * HOUR)
    const one = m.module()
    for (const projectPath of [other, dir]) {
      one.runs.know(projectPath)
      await one.runs.recovered(projectPath)
    }
    expect(hasCutOff(one.runs, dir)).toBe(true)
    appendFileSync(file, `${typed(now - 1000)}\n`)
    await one.runs.watch()
    expect(hasCutOff(one.runs, dir)).toBe(false)
  })

  test('a "resumed after a restart" line goes once the person types a prompt in it; the module’s own line and the turn it starts do not count', async () => {
    const m = machine()
    const dir = project()
    m.records(dir, A)
    born(dir, HERE, A, null, { label: 'tighten the methods' })
    markSession(dir, A, (entry) => {
      entry.working = new Date(now - 60_000).toISOString()
      return true
    })
    const file = transcript(dir, A, [typed(now - 120_000), said(now - 110_000, 'tool_use')])
    const one = m.module()
    one.runs.know(dir)
    await one.runs.recovered(dir)
    const resumedAt = Date.parse(entryOf(dir, A)!.resumed!.at)
    expect(one.runs.activity(dir).some((row) => row.id === `resumed:${A}`)).toBe(true)
    appendFileSync(file, `${typed(resumedAt + 10, RESUME_LINE)}\n`)
    markSession(dir, A, (entry) => {
      entry.stated = { state: 'working', since: resumedAt + 60_000 }
      return true
    })
    await one.runs.readCutOffs(dir, true)
    expect(one.runs.activity(dir).some((row) => row.id === `resumed:${A}`)).toBe(true)
    appendFileSync(file, `${typed(resumedAt + 120_000)}\n`)
    await one.runs.readCutOffs(dir, true)
    expect(one.runs.activity(dir).some((row) => row.id === `resumed:${A}`)).toBe(false)
    expect(entryOf(dir, A)?.resumed?.told).toBe(true)
  })

  test('a "needs you" line of a background conversation nobody here views goes once its transcript has a prompt after it', async () => {
    const m = machine()
    const dir = project()
    m.records(dir, C)
    born(dir, HERE, C, null, { label: 'asks' })
    m.background.set(C, { session: C, kind: 'background', called: 'background', handle: C.slice(0, 8), pid: 4243, cwd: dir, startedAt: Date.now(), name: '', state: 'needs-you' })
    const one = m.module()
    one.runs.know(dir)
    await one.runs.recovered(dir)
    await one.runs.watch()
    const row = one.runs.activity(dir).find((item) => item.id === C)
    expect(row?.state).toBe('attention')
    transcript(dir, C, [typed(row!.since + 5000)])
    await one.runs.readCutOffs(dir, true)
    expect(one.runs.activity(dir).some((item) => item.id === C)).toBe(false)
  })
})

describe('the setting "Resume conversations cut off by a restart"', () => {
  test('on unless a person turned it off, and drawn as a toggle no agent can press', () => {
    const dir = project()
    expect(readSettings(dir)).toEqual({ resumeCutOff: true, model: '', statusLine: true, folders: [], wakeOnMessages: true, actOnMessages: true, remindTurnEnd: true, spaceRunMode: 'auto' })
    writeSettings(dir, { resumeCutOff: false })
    expect(readSettings(dir)).toEqual({ resumeCutOff: false, model: '', statusLine: true, folders: [], wakeOnMessages: true, actOnMessages: true, remindTurnEnd: true, spaceRunMode: 'auto' })
    expect(resumeToggle(false)).toEqual([{ kind: 'toggle', id: 'resume-cut-off', label: 'Resume conversations cut off by a restart', icon: 'refresh', checked: false }])
    expect(resumeToggle(true)[0]).not.toHaveProperty('agents')
    expect(resumeToggle(null)).toEqual([])
  })

  test('“Status line in sessions” sits beside it: on unless turned off, a toggle no agent can press', () => {
    const dir = project()
    expect(readSettings(dir).statusLine).toBe(true)
    writeSettings(dir, { statusLine: false })
    expect(readSettings(dir)).toEqual({ resumeCutOff: true, model: '', statusLine: false, folders: [], wakeOnMessages: true, actOnMessages: true, remindTurnEnd: true, spaceRunMode: 'auto' })
    expect(statusLineToggle(false)).toEqual([{ kind: 'toggle', id: 'status-line', label: 'Status line in sessions', checked: false }])
    expect(statusLineToggle(true)[0]).not.toHaveProperty('agents')
    expect(statusLineToggle(null)).toEqual([])
  })

  test('its door is the page’s: without the ticket nothing is read or changed', async () => {
    const dir = project()
    const query = new URLSearchParams({ projectPath: dir })
    expect((await answer('GET', '/api/settings', query, null, null))?.status).toBe(403)
    expect((await answer('POST', '/api/settings', new URLSearchParams(), { projectPath: dir, resumeCutOff: false }, null))?.status).toBe(403)
    expect(readSettings(dir).resumeCutOff).toBe(true)
    const changed = await answer('POST', '/api/settings', new URLSearchParams(), { projectPath: dir, resumeCutOff: false }, TICKET)
    expect(changed?.body).toMatchObject({ ok: true, settings: { resumeCutOff: false } })
    expect((await answer('GET', '/api/settings', query, null, TICKET))?.body).toMatchObject({ ok: true, settings: { resumeCutOff: false } })
    expect((await answer('POST', '/api/settings', new URLSearchParams(), { projectPath: dir, resumeCutOff: 'no' }, TICKET))?.status).toBe(400)
  })
})

describe('the command lines, as Claude Code 2.1.306 takes and answers them', () => {
  test('--bg: a new one by name, a woken one with no flag when its options are saved, the line before any flag', () => {
    const B = '22222222-2222-4222-8222-222222222222'
    expect(PROGRAM.backgroundArgs!(null, 'proj · thesis', false)).toEqual(['--name', 'proj · thesis'])
    expect(PROGRAM.backgroundArgs!(B, 'proj · thesis', false)).toEqual(['--resume', B, '--name', 'proj · thesis'])
    expect(PROGRAM.backgroundArgs!(B, 'proj · thesis', true, RESUME_LINE)).toEqual(['--resume', B, RESUME_LINE])
    expect(() => PROGRAM.backgroundArgs!('--dangerously-skip-permissions', undefined, true)).toThrow()
  })

  test('what --bg prints is read for the handle, and the session for it from `agents --json`', async () => {
    const bin = mkdtempSync(join(tmpdir(), 'kehikko-claude-bg-'))
    made.push(bin)
    const file = join(bin, 'claude')
    /* What 2.1.306 printed, measured with a scratch CLAUDE_CONFIG_DIR. */
    writeFileSync(
      file,
      `#!/bin/sh
case "$1" in
  --bg) printf 'Starting background service…\\nbackgrounded · 44e0eb81 · scratch-test (idle — send a prompt to start)\\n  claude agents             list sessions\\n  claude attach 44e0eb81    open in this terminal\\n' ;;
  agents) printf '[{"pid":58552,"id":"44e0eb81","cwd":"/p","kind":"background","startedAt":1,"sessionId":"44e0eb81-bbea-4822-a670-f5071ed22ac9","name":"scratch-test","status":"idle","state":"blocked"}]' ;;
  stop) echo "stopped $2" ;;
  rm) echo "removed $2" ;;
esac
`,
      { mode: 0o755 },
    )
    const woke = await PROGRAM.background!(file, ['--name', 'scratch-test'], bin)
    expect(woke).toMatchObject({ ok: true, handle: '44e0eb81', active: { session: '44e0eb81-bbea-4822-a670-f5071ed22ac9', kind: 'background', state: 'needs-you' } })
    expect(await PROGRAM.stop!(file, '44e0eb81')).toBe(true)
    expect(await PROGRAM.remove!(file, '44e0eb81')).toBe(true)
    writeFileSync(file, `#!/bin/sh\necho 'Workspace not trusted. Run \`claude\` in /p once and accept the trust prompt, then retry.' >&2\n`, { mode: 0o755 })
    expect(await PROGRAM.background!(file, [], bin)).toEqual({ ok: false, why: 'Workspace not trusted. Run `claude` in /p once and accept the trust prompt, then retry.' })
    /* Not a refusal: it may have started, so it is not to be started again elsewhere. */
    writeFileSync(file, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    expect(await PROGRAM.background!(file, [], bin)).toMatchObject({ ok: false, unsure: true })
    writeFileSync(file, `#!/bin/sh\n[ "$1" = --bg ] && echo 'backgrounded · 44e0eb81 · x' || echo '[]'\n`, { mode: 0o755 })
    expect(await PROGRAM.background!(file, [], bin)).toMatchObject({ ok: false, unsure: true })
  }, 15_000)
})

/**
 * The person's machine as their log showed it: every skill this module offers is one they installed
 * through Kehikot (`~/.claude/skills/<name>/.kehikot-skill.json`), so a session had no skill of its
 * own to be given — and was given no plugin at all, so neither its hooks nor its status line ran,
 * and nothing told it its place. Each way a conversation is started here must still give it the
 * plugin and its hooks, and its first prompt must file it.
 */
describe('with every skill already installed in the person’s own config', () => {
  const config = process.env.CLAUDE_CONFIG_DIR!
  /* The scratch config is shared with every other test, which expects no `skills` folder in it: made here, and taken away again. */
  let had = false
  const installed = () => {
    had = existsSync(join(config, 'skills'))
    for (const one of skillDeclarations()) {
      mkdirSync(join(config, 'skills', one.name), { recursive: true })
      writeFileSync(join(config, 'skills', one.name, '.kehikot-skill.json'), JSON.stringify({ version: one.version }))
    }
  }
  const uninstalled = () => {
    for (const one of skillDeclarations()) rmSync(join(config, 'skills', one.name), { recursive: true, force: true })
    if (!had) rmSync(join(config, 'skills'), { recursive: true, force: true })
  }
  const pluginOf = (args: string[]) => (args.includes('--plugin-dir') ? args[args.indexOf('--plugin-dir') + 1]! : null)
  const hooked = (plugin: string | null) => {
    expect(plugin).not.toBeNull()
    expect(Object.keys(JSON.parse(readFileSync(join(plugin!, 'hooks', 'hooks.json'), 'utf8')).hooks)).toEqual(['SessionStart', 'UserPromptSubmit', 'SubagentStart', 'PostToolUse', 'PreToolUse', 'PermissionRequest'])
    expect(existsSync(join(plugin!, 'context.sh'))).toBe(true)
    return readFileSync(join(plugin!, 'kehikot', 'token'), 'utf8')
  }

  test('a new conversation in the background is given its plugin, and its first prompt files it as the kehikko’s own', async () => {
    installed()
    try {
      const m = machine()
      const dir = project()
      const one = m.module({ plugins: true, configBase: project() })
      const run = (await one.runs.open(open(dir, null), new Watcher())) as Run
      expect(isRun(run)).toBe(true)
      const token = hooked(pluginOf(m.calls.bg[0]!))
      expect(token).toBe(run.token!)
      /* What context.sh posts at the first prompt, once Claude Code holds a record of it. */
      m.records(dir, run.id)
      const answer = await one.runs.context('UserPromptSubmit', run.id, token)
      expect(answer?.hookSpecificOutput.additionalContext).toContain('belongs to project')
      expect(entryOf(dir, run.id)).toMatchObject({ home: placeKey(HERE), token })
      expect(one.logged.some((line) => line.includes('filed under the place it was started at, as its kehikko’s own (it had none) — no /kehikot-here needed'))).toBe(true)
    } finally {
      uninstalled()
    }
  })

  test('a recorded conversation resumed into the background is given its plugin too', async () => {
    installed()
    try {
      const m = machine()
      const dir = project()
      m.records(dir, A)
      const one = m.module({ plugins: true, configBase: project() })
      await one.runs.open(open(dir, A), new Watcher())
      expect(m.calls.bg[0]!.slice(0, 2)).toEqual(['--resume', A])
      const token = hooked(pluginOf(m.calls.bg[0]!))
      await one.runs.context('SessionStart', A, token)
      expect(entryOf(dir, A)?.home).toBe(placeKey(HERE))
    } finally {
      uninstalled()
    }
  })

  test('woken from its saved options, the plugin folder those options name is written again', async () => {
    installed()
    try {
      const m = machine()
      const dir = project()
      const base = project()
      m.records(dir, A)
      const first = m.module({ plugins: true, configBase: base })
      await first.runs.open(open(dir, A), new Watcher())
      const plugin = pluginOf(m.calls.bg[0]!)
      first.runs.endAll()
      await settle()
      /* Stopped (a restart of the computer): woken with no flags, and the folder it names is whole. */
      m.background.clear()
      rmSync(plugin!, { recursive: true, force: true })
      const second = m.module({ plugins: true, configBase: base })
      await second.runs.open(open(dir, A), new Watcher())
      expect(m.calls.bg[1]).toEqual(['--resume', A])
      hooked(plugin)
    } finally {
      uninstalled()
    }
  })

  test('a background session started here is given the module’s own status line, and each wake follows the setting as it is then', async () => {
    installed()
    try {
      const m = machine()
      const dir = project()
      const base = project()
      m.records(dir, A)
      const first = m.module({ plugins: true, configBase: base, tells: true })
      await first.runs.open(open(dir, A), new Watcher())
      const args = m.calls.bg[0]!
      const plugin = pluginOf(args)!
      /* Its --settings are its status line only, at no padding; the person has none of their own. */
      expect(JSON.parse(args[args.indexOf('--settings') + 1]!)).toEqual({ statusLine: { type: 'command', command: `/bin/sh '${plugin}/statusline.sh'`, padding: 0 } })
      expect(readFileSync(join(plugin, 'kehikot', 'compose'), 'utf8')).toBe(process.execPath)
      expect(existsSync(join(plugin, 'kehikot', 'statusline'))).toBe(false)
      expect(existsSync(join(plugin, 'statusline-line.mjs'))).toBe(true)
      first.runs.endAll()
      await settle()
      /* Stopped; the person turns the setting off; woken from its saved options, its script prints nothing of the module's. */
      m.background.clear()
      writeSettings(dir, { statusLine: false })
      const second = m.module({ plugins: true, configBase: base, tells: true })
      await second.runs.open(open(dir, A), new Watcher())
      expect(m.calls.bg[1]).toEqual(['--resume', A])
      expect(existsSync(join(plugin, 'kehikot', 'compose'))).toBe(false)
      /* And one started new with the setting off is given no --settings at all, as before. */
      const other = project()
      writeSettings(other, { statusLine: false })
      await second.runs.open(open(other, null), new Watcher())
      expect(m.calls.bg[2]!).not.toContain('--settings')
    } finally {
      uninstalled()
    }
  })

  test('one opened in this terminal (no background) is given its plugin too', async () => {
    installed()
    try {
      const m = machine()
      const dir = project()
      const one = m.module({ backgrounds: false, plugins: true, configBase: project() })
      await one.runs.open(open(dir, null), new Watcher())
      hooked(pluginOf(one.ptys[0]!.args))
    } finally {
      uninstalled()
    }
  })
})

/* ------------------------------------------------------------------ *
 * "Needs you": the program asked something, and the person has not seen it
 * ------------------------------------------------------------------ */

describe('needs you only for a question the person has not seen', () => {
  /** A follower, as a framed page is: the activity list and the notices. */
  function page(runs: Runs) {
    const lists: ReturnType<Runs['activity']>[] = []
    const got: { state: string }[] = []
    runs.subscribe({ notices: true, state: () => {}, notice: (notice) => got.push(notice), activity: (rows) => lists.push(rows) })
    const attention = () => (lists.at(-1) ?? []).filter((row) => row.state === 'attention')
    return { lists, got, attention }
  }
  /** What `claude agents --json` says the background job is doing now. */
  const says = (m: ReturnType<typeof machine>, id: string, state: Active['state']) => m.background.set(id, { ...m.background.get(id)!, state })

  /** A new conversation, run in the background as this module runs one, at its empty prompt and on nobody's screen. */
  async function fresh() {
    const m = machine()
    const dir = project()
    const one = m.module()
    const viewer = new Watcher()
    const run = (await one.runs.open(open(dir, null), viewer)) as Run
    one.runs.look(run, viewer, false)
    const id = run.id
    return { m, dir, one, viewer, run, id, ...page(one.runs) }
  }
  /** The person sent a prompt: the program recorded the conversation, and it is filed at its place. */
  async function prompted(f: Awaited<ReturnType<typeof fresh>>) {
    f.m.records(f.dir, f.id)
    await f.one.runs.settle(f.run)
    expect(f.run.settled).toBe(f.id)
    says(f.m, f.id, 'working')
    await f.one.runs.watch()
  }

  test('an empty new session needs nobody, even when its program calls it blocked at its prompt', async () => {
    const f = await fresh()
    expect(f.attention()).toEqual([])
    /* Claude Code says a job is blocked before any turn — on a new project MCP server to approve, say. */
    says(f.m, f.id, 'needs-you')
    await f.one.runs.watch()
    expect(f.run.state).toBeNull()
    expect(f.attention()).toEqual([])
    expect(f.got).toEqual([])
  })

  test('after its first real question it does, once, in the Inbox and as a notice', async () => {
    const f = await fresh()
    await prompted(f)
    says(f.m, f.id, 'needs-you')
    await f.one.runs.watch()
    expect(f.attention()).toMatchObject([{ id: f.id, state: 'attention' }])
    expect(f.got.map((one) => one.state)).toEqual(['needs-you'])
  })

  test('a question asked before the record was read is taken once it is: the next asking', async () => {
    const f = await fresh()
    says(f.m, f.id, 'needs-you')
    await f.one.runs.watch()
    expect(f.attention()).toEqual([])
    f.m.records(f.dir, f.id)
    await f.one.runs.settle(f.run)
    await f.one.runs.watch()
    expect(f.attention()).toHaveLength(1)
  })

  test('answering it withdraws it', async () => {
    const f = await fresh()
    await prompted(f)
    says(f.m, f.id, 'needs-you')
    await f.one.runs.watch()
    expect(f.attention()).toHaveLength(1)
    f.one.runs.type(f.run, 'y')
    expect(f.run.state).toBe('working')
    expect(f.attention()).toEqual([])
  })

  test('opening it withdraws it, and looking away again does not bring it back', async () => {
    const f = await fresh()
    await prompted(f)
    says(f.m, f.id, 'needs-you')
    await f.one.runs.watch()
    expect(f.attention()).toHaveLength(1)
    f.one.runs.look(f.run, f.viewer, true)
    expect(f.attention()).toEqual([])
    f.one.runs.look(f.run, f.viewer, false)
    await f.one.runs.watch()
    expect(f.attention()).toEqual([])
    expect(f.run.state).toBe('needs-you')
    expect(entryOf(f.dir, f.id)?.looked).toBeDefined()
    /* It moves on and asks again, on nobody's screen: news again, and the mark is gone. */
    says(f.m, f.id, 'working')
    await f.one.runs.watch()
    expect(entryOf(f.dir, f.id)?.looked).toBeUndefined()
    says(f.m, f.id, 'needs-you')
    await f.one.runs.watch()
    expect(f.attention()).toHaveLength(1)
  })

  test('a session that ends withdraws it', async () => {
    const f = await fresh()
    await prompted(f)
    says(f.m, f.id, 'needs-you')
    await f.one.runs.watch()
    expect(f.attention()).toHaveLength(1)
    f.one.runs.end(f.id)
    await settle()
    expect(f.lists.at(-1)).toEqual([])
  })

  test('a restart does not bring back a question the person saw — and does not hide one they did not', async () => {
    const f = await fresh()
    await prompted(f)
    says(f.m, f.id, 'needs-you')
    await f.one.runs.watch()
    f.one.runs.look(f.run, f.viewer, true)
    f.one.runs.look(f.run, f.viewer, false)
    expect(f.attention()).toEqual([])
    /* The module restarts; the background conversation is still waiting. */
    f.one.runs.endAll()
    await settle()
    const second = f.m.module()
    const p = page(second.runs)
    second.runs.know(f.dir)
    await second.runs.watch()
    expect(second.runs.activity(f.dir).filter((row) => row.state === 'attention')).toEqual([])
    expect(p.got).toEqual([])
    /* Its view again, behind another on the page: still nothing. */
    const viewer = new Watcher()
    const again = (await second.runs.open(open(f.dir, f.id), viewer)) as Run
    second.runs.look(again, viewer, false)
    await second.runs.watch()
    expect(again.state).toBe('needs-you')
    expect(second.runs.activity(f.dir).filter((row) => row.state === 'attention')).toEqual([])

    /* One nobody saw before the restart is still said after it. */
    const g = await fresh()
    await prompted(g)
    says(g.m, g.id, 'needs-you')
    await g.one.runs.watch()
    g.one.runs.endAll()
    await settle()
    const third = g.m.module()
    third.runs.know(g.dir)
    await third.runs.watch()
    expect(third.runs.activity(g.dir).filter((row) => row.state === 'attention').map((row) => row.id)).toEqual([g.id])
  })

  test('a question that arrives while the person has it on screen is saved as seen: a restart does not bring it back (#59)', async () => {
    const f = await fresh()
    await prompted(f)
    f.one.runs.look(f.run, f.viewer, true)
    says(f.m, f.id, 'needs-you')
    await f.one.runs.watch()
    expect(f.run.state).toBe('needs-you')
    expect(f.attention()).toEqual([])
    expect(entryOf(f.dir, f.id)?.looked).toBeDefined()
    f.one.runs.endAll()
    await settle()
    const second = f.m.module()
    second.runs.know(f.dir)
    await second.runs.watch()
    expect(second.runs.activity(f.dir).filter((row) => row.state === 'attention')).toEqual([])
  })

  test('one seen in memory before the record was written is written on the next look', async () => {
    const f = await fresh()
    await prompted(f)
    says(f.m, f.id, 'needs-you')
    await f.one.runs.watch()
    f.run.seen = true
    expect(entryOf(f.dir, f.id)?.looked).toBeUndefined()
    f.one.runs.look(f.run, f.viewer, true)
    expect(entryOf(f.dir, f.id)?.looked).toBeDefined()
  })

  test('a page the host keeps hidden is not looking: a question that arrives then stays, and coming back is seeing it', async () => {
    const f = await fresh()
    await prompted(f)
    f.one.runs.look(f.run, f.viewer, true)
    /* The person left for a kehikko this module is not on: the page says the view is not watched. */
    f.one.runs.look(f.run, f.viewer, false)
    says(f.m, f.id, 'needs-you')
    await f.one.runs.watch()
    expect(f.attention()).toMatchObject([{ id: f.id, state: 'attention' }])
    expect(entryOf(f.dir, f.id)?.looked).toBeUndefined()
    /* Back: shown again, watched again. */
    f.one.runs.look(f.run, f.viewer, true)
    expect(f.attention()).toEqual([])
    expect(entryOf(f.dir, f.id)?.looked).toBeDefined()
  })

  test('a view that opens on a hidden page (w: false in its opening) is not a look', async () => {
    const f = await fresh()
    await prompted(f)
    says(f.m, f.id, 'needs-you')
    await f.one.runs.watch()
    f.one.runs.endAll()
    await settle()
    const second = f.m.module()
    const p = page(second.runs)
    second.runs.know(f.dir)
    await second.runs.watch()
    const viewer = new Watcher()
    const again = (await second.runs.open({ ...open(f.dir, f.id), unwatched: true }, viewer)) as Run
    await second.runs.watch()
    expect(again.looking.size).toBe(0)
    expect(entryOf(f.dir, f.id)?.looked).toBeUndefined()
    expect(second.runs.activity(f.dir).filter((row) => row.state === 'attention').map((row) => row.id)).toEqual([f.id])
    void p
  })
})

describe('an Inbox item keeps its since while its state does: the same item is never news again', () => {
  /*
   * The person's words: "the notice of an instance that I have already opened keeps on reopening".
   * The host takes a new `since` for the item having entered its state again: unseen, a toast and a
   * chime. A finished conversation was said with a new `since` every time a view of it opened
   * (the run said it), closed (the background sweep said it again) and after every restart of this
   * module. Only a move to another state may start a new one.
   */
  const says = (m: ReturnType<typeof machine>, id: string, state: Active['state']) => m.background.set(id, { ...m.background.get(id)!, state })
  const rowOf = (runs: Runs, dir: string, id: string) => runs.activity(dir).find((row) => row.id === id)

  test('a view opening and closing, and a restart, keep it; a new turn moves it', async () => {
    let clock = 1_000_000
    const now = () => clock
    const m = machine()
    const dir = project()
    const one = m.module({ now })
    const viewer = new Watcher()
    const run = (await one.runs.open(open(dir, null), viewer)) as Run
    const id = run.id
    m.records(dir, id)
    await one.runs.settle(run)
    says(m, id, 'working')
    await one.runs.watch()
    clock += 60_000
    says(m, id, 'finished')
    await one.runs.watch()
    const finished = rowOf(one.runs, dir, id)
    expect(finished).toMatchObject({ state: 'done', since: clock })
    const since = finished!.since

    /* The view closes (the page let it go): the background sweep says it now. */
    clock += 60_000
    one.runs.endAll()
    await settle()
    await one.runs.watch()
    expect(rowOf(one.runs, dir, id)).toMatchObject({ state: 'done', since })

    /* The module restarts: nothing in memory, the record says it. */
    clock += 60_000
    const second = m.module({ now })
    second.runs.know(dir)
    await second.runs.watch()
    expect(rowOf(second.runs, dir, id)).toMatchObject({ state: 'done', since })

    /* The person opens it from the Inbox: a view of it says it now, the same item. */
    clock += 60_000
    const look = new Watcher()
    const again = (await second.runs.open(open(dir, id), look)) as Run
    expect(again.state).toBe('finished')
    expect(rowOf(second.runs, dir, id)).toMatchObject({ state: 'done', since })

    /* A real change: a new turn, and it finishes again. That is news, with its own since. */
    clock += 60_000
    says(m, id, 'working')
    await second.runs.watch()
    clock += 60_000
    says(m, id, 'finished')
    await second.runs.watch()
    expect(rowOf(second.runs, dir, id)).toMatchObject({ state: 'done', since: clock })
    expect(entryOf(dir, id)?.stated).toEqual({ state: 'finished', since: clock })
  })

  test('a question keeps its since across a restart, so the host does not ask the person again', async () => {
    let clock = 5_000_000
    const now = () => clock
    const m = machine()
    const dir = project()
    const one = m.module({ now })
    const viewer = new Watcher()
    const run = (await one.runs.open(open(dir, null), viewer)) as Run
    one.runs.look(run, viewer, false)
    const id = run.id
    m.records(dir, id)
    await one.runs.settle(run)
    says(m, id, 'working')
    await one.runs.watch()
    clock += 1000
    says(m, id, 'needs-you')
    await one.runs.watch()
    const asked = rowOf(one.runs, dir, id)
    expect(asked).toMatchObject({ state: 'attention', since: clock })
    one.runs.endAll()
    await settle()
    clock += 120_000
    const second = m.module({ now })
    second.runs.know(dir)
    await second.runs.watch()
    expect(rowOf(second.runs, dir, id)).toMatchObject({ state: 'attention', since: asked!.since })
  })
})

describe('the project’s other folders, for a conversation in the background', () => {
  test('started with one --add-dir each; woken with no flags while they are the same; carried on with the folders now when they changed', async () => {
    const m = machine()
    const dir = project()
    const one = project()
    const two = project()
    m.records(dir, A)
    writeSettings(dir, { folders: [one] })
    const first = m.module()
    const run = (await first.runs.open(open(dir, A), new Watcher())) as Run
    const args = m.calls.bg[0]!
    expect(args.slice(0, 2)).toEqual(['--resume', A])
    expect(args.filter((word, n) => args[n - 1] === '--add-dir')).toEqual([one])
    expect(run.folders).toEqual([one])
    await settle()
    expect(entryOf(dir, A)).toMatchObject({ background: true, folders: [one] })
    first.runs.endAll()
    await settle()

    /* Stopped; the same folders: woken from its saved options, with no flag. */
    m.background.clear()
    await m.module().runs.open(open(dir, A), new Watcher())
    expect(m.calls.bg[1]).toEqual(['--resume', A])

    /* The person changed them: the next wake gives the folders now, which carries it on with them. */
    m.background.clear()
    writeSettings(dir, { folders: [one, two] })
    await m.module().runs.open(open(dir, A), new Watcher())
    const again = m.calls.bg[2]!
    expect(again.filter((word, n) => again[n - 1] === '--add-dir')).toEqual([one, two])
  })

  test('a running one is told the folders changed, and a restart for that is taken', async () => {
    const m = machine()
    const dir = project()
    const one = project()
    m.records(dir, A)
    const mod = m.module()
    const viewer = new Watcher()
    await mod.runs.open(open(dir, A), viewer)
    await settle()
    writeSettings(dir, { folders: [one] })
    mod.runs.settingsSaved(dir)
    expect(viewer.said.at(-1)).toEqual({ session: A, folders: 'changed' })
    expect(mod.runs.restartIn(A, 'folders')).toBe(true)
  })
})
