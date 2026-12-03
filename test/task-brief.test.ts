import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

import { startTask } from '../hostServices.ts'
import { Runs, headless, type Viewer } from '../live.ts'
import { PROGRAM, recordDirs, type Program } from '../program.ts'
import { spawnPty } from '../pty.ts'

/**
 * A task's brief is never lost in silence, given twice, or typed into a question (`startTask` in live.ts).
 *
 * The real `Runs`, the real `program.ts` and a real pty, running the stand-in `claude` in a folder it
 * does not trust (STANDIN_TRUST): `--bg` refuses, and the session in the terminal asks before it takes
 * anything. What the question read is in `trust-heard`; what the conversation was given is its record.
 * Time is moved on rather than waited for.
 */

const made: string[] = []
const dir = (name: string) => {
  const one = realpathSync(mkdtempSync(join(tmpdir(), `kehikko-claude-brief-${name}-`)))
  made.push(one)
  return one
}
afterAll(() => {
  for (const one of made) rmSync(one, { recursive: true, force: true })
})

const had = { ...process.env }
const opened: Runs[] = []
afterEach(() => {
  for (const runs of opened.splice(0)) runs.endAll()
  for (const name of ['PATH', 'CLAUDE_CONFIG_DIR', 'STANDIN_BG', 'STANDIN_TRUST']) {
    if (had[name] === undefined) delete process.env[name]
    else process.env[name] = had[name]
  }
})

const until = async (what: () => boolean, ms = 8_000) => {
  const end = Date.now() + ms
  while (!what()) {
    if (Date.now() > end) throw new Error(`never: ${what}`)
    await new Promise((done) => setTimeout(done, 20))
  }
}
const quietly = (ms: number) => new Promise((done) => setTimeout(done, ms))

type Reported = { session: string; conversation: string | null; outcome: string; why: string }

/** A folder, a Claude Code that does not trust it yet, and a module: its clock can be moved on. */
function machine(options: { trust?: boolean; background?: boolean; program?: Partial<Program> } = {}) {
  const bin = dir('bin')
  copyFileSync(join(import.meta.dir, 'stand-in', 'claude'), join(bin, 'claude'))
  chmodSync(join(bin, 'claude'), 0o755)
  const config = dir('config')
  process.env.PATH = `${bin}${delimiter}${had.PATH ?? ''}`
  process.env.CLAUDE_CONFIG_DIR = config
  if (options.trust !== false) process.env.STANDIN_TRUST = '1'
  else delete process.env.STANDIN_TRUST
  if (options.background !== false) process.env.STANDIN_BG = '1'
  else delete process.env.STANDIN_BG
  const program: Program = { ...PROGRAM, ...options.program }
  const project = dir('project')
  let skew = 0
  const module = () => {
    const runs = new Runs({
      program,
      heldWait: 0,
      every: null,
      watchEvery: null,
      meterEvery: null,
      grace: 10,
      now: () => Date.now() + skew,
      screen: headless,
      doors: async () => null,
      place: async () => null,
      configBase: config,
      spawn: (file, args, asked) => spawnPty(file, args, { name: 'xterm-256color', ...asked }),
    })
    opened.push(runs)
    return runs
  }
  const runs = module()
  const reports: Reported[] = []
  const fetch = (async (_url: string, init?: RequestInit) => {
    reports.push((JSON.parse(String(init?.body)) as { params: Reported }).params)
    return Response.json({ ok: true, data: { outcome: 'told', why: '' } })
  }) as unknown as typeof globalThis.fetch
  return {
    project,
    program,
    runs,
    module,
    reports,
    later: (ms: number) => void (skew += ms),
    start: (brief: string) => startTask({ project, brief, place: null, title: 'Thing' }, { program, start: (p, place, b, title, handle) => runs.startTask(p, place, b, title, handle), report: { env: { KEHIKOT_HOST: 'http://127.0.0.1:4170' }, fetch, log: () => {} } }),
    /** What the trust question read, a line each. */
    heard: () => (existsSync(join(config, 'trust-heard')) ? readFileSync(join(config, 'trust-heard'), 'utf8').split('\n').slice(0, -1) : []),
    /** Every prompt any conversation of the folder was given. */
    given: () =>
      recordDirs(project)
        .filter((folder) => existsSync(folder))
        .flatMap((folder) => readdirSync(folder).map((file) => readFileSync(join(folder, file), 'utf8')))
        .flatMap((text) => text.split('\n').filter(Boolean).map((row) => (JSON.parse(row) as { message: { content: string } }).message.content)),
  }
}

/** Wait until the run's program has asked whether to trust the folder. */
const asking = async (m: ReturnType<typeof machine>, count = 1) => {
  await until(() => m.runs.sessions().length >= count)
  await quietly(600)
}

describe('a task whose program asks something before it takes the brief', () => {
  test('a minute at the question: reported failed, in words, with nothing typed into it; answered later, the brief is given once', async () => {
    const m = machine()
    const said = await m.start('Review !4721.')
    expect(said).toMatchObject({ outcome: 'started', pending: true })
    await asking(m)
    expect(m.reports).toEqual([])
    m.later(61_000)
    await until(() => m.reports.length > 0)
    expect(m.reports[0]).toMatchObject({ session: said.session!, conversation: null, outcome: 'failed' })
    expect(m.reports[0]!.why).toMatch(/has not taken the task/)
    expect(m.reports[0]!.why).toMatch(/trust this folder/)
    expect(m.reports[0]!.why).toMatch(/Open the conversation and answer it/)
    expect(m.heard()).toEqual([])
    expect(m.given()).toEqual([])
    /* The person can open it: the handle they were given stands for it, and it still runs. */
    const run = m.runs.sessions()[0]!
    expect(m.runs.handled(said.session!)?.session).toBe(run.id)
    expect(run.ended).toBe(false)
    m.runs.type(run, '\r')
    await until(() => m.given().length > 0)
    await quietly(1_200)
    expect(m.given()).toEqual(['Review !4721.'])
    expect(m.heard()).toEqual([''])
    expect(m.reports).toHaveLength(1)
  }, 20_000)

  test('answered within the minute: reported started, with the brief given once', async () => {
    const m = machine()
    await m.start('Review !4721.')
    await asking(m)
    const run = m.runs.sessions()[0]!
    m.runs.type(run, '1\r')
    await until(() => m.reports.length > 0)
    expect(m.reports[0]).toMatchObject({ conversation: run.id, outcome: 'started' })
    await quietly(800)
    expect(m.given()).toEqual(['Review !4721.'])
    expect(m.heard()).toEqual(['1'])
  }, 20_000)

  test('answered no, or ended before the answer: reported failed, and nothing is given', async () => {
    const m = machine()
    await m.start('Review !4721.')
    await asking(m)
    m.runs.type(m.runs.sessions()[0]!, '2\r')
    await until(() => m.reports.length > 0)
    expect(m.reports[0]).toMatchObject({ conversation: null, outcome: 'failed' })
    expect(m.reports[0]!.why).toMatch(/ended before it was ready for the task/)
    expect(m.given()).toEqual([])
    expect(m.heard()).toEqual(['2'])
  }, 20_000)

  test('two starts: each question is its own, and each brief goes to its own conversation once', async () => {
    const m = machine()
    await m.start('The first.')
    await m.start('The second.')
    await asking(m, 2)
    m.later(61_000)
    await until(() => m.reports.length === 2)
    expect(m.reports.map((one) => one.outcome)).toEqual(['failed', 'failed'])
    const [one, two] = m.runs.sessions()
    m.runs.type(one!, '\r')
    await until(() => m.given().length === 1)
    m.runs.type(two!, '\r')
    await until(() => m.given().length === 2)
    await quietly(800)
    expect(m.given().sort()).toEqual(['The first.', 'The second.'])
    expect(m.heard()).toEqual(['', ''])
  }, 20_000)

  test('a person who looks and leaves ends nothing, and a question left for hours is not put away', async () => {
    const m = machine()
    await m.start('Review !4721.')
    await asking(m)
    const run = m.runs.sessions()[0]!
    const viewer: Viewer = { output() {}, say() {}, close() {} } as unknown as Viewer
    await m.runs.open({ what: 'session', projectPath: m.project, place: run.at!, session: run.id, cols: 80, rows: 24 }, viewer)
    m.runs.detach(run, viewer)
    await quietly(300)
    m.later(5 * 60 * 60_000)
    expect(m.runs.rest()).toEqual([])
    expect(run.ended).toBe(false)
    /* The start has stopped waiting for it: answered from here on, nothing but what the program prints says it took the brief. */
    await until(() => m.reports.length > 0)
    expect(m.reports[0]).toMatchObject({ outcome: 'failed' })
    m.runs.type(run, '\r')
    await until(() => m.given().length > 0)
    expect(m.given()).toEqual(['Review !4721.'])
    /* Once it has the brief it is a session like any other. */
    await until(() => run.settled !== null)
    m.later(5 * 60 * 60_000)
    expect(m.runs.rest()).toEqual([run])
  }, 20_000)

  test('the module restarted at the question: nothing is typed anywhere, then or afterwards', async () => {
    const m = machine()
    await m.start('Review !4721.')
    await asking(m)
    m.runs.endAll()
    await until(() => m.runs.sessions().length === 0)
    const again = m.module()
    again.know(m.project)
    await again.recovered(m.project)
    await quietly(500)
    expect(again.sessions()).toEqual([])
    expect(m.heard()).toEqual([])
    expect(m.given()).toEqual([])
  }, 20_000)
})

describe('a task in a terminal with nothing asked', () => {
  test('a copy without --bg is given the brief once, and reported started', async () => {
    const m = machine({ trust: false, background: false })
    await m.start('Do the thing.')
    await until(() => m.reports.length > 0)
    expect(m.reports[0]!.outcome).toBe('started')
    await quietly(800)
    expect(m.given()).toEqual(['Do the thing.'])
  }, 20_000)

  test('a brief that reads as a flag is given too, and never as one', async () => {
    const m = machine({ trust: false, background: false })
    await m.start('- fix the list')
    await until(() => m.reports.length > 0)
    expect(m.reports[0]!.outcome).toBe('started')
    expect(m.given()).toEqual(['Task: - fix the list'])
  }, 20_000)

  test('a background start Claude Code did not answer for is not started a second time: reported failed', async () => {
    for (const unsure of [true, undefined] as const) {
      const m = machine({ trust: false, program: { background: async () => ({ ok: false, why: 'it said nothing', ...(unsure ? { unsure } : {}) }) } })
      await m.start('Do the thing.')
      await until(() => m.reports.length > 0)
      expect(m.reports[0]!.outcome).toBe(unsure ? 'failed' : 'started')
      if (unsure) expect(m.reports[0]!.why).toMatch(/did not say whether it took the task/)
      expect(m.given()).toEqual(unsure ? [] : ['Do the thing.'])
    }
  }, 20_000)
})
