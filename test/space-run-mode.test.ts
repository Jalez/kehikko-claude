import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

import { agentSettingIssue } from 'kehikot-agent-kit/serve/settings'
import { CANT_TELL } from 'kehikot-agent-kit/serve/needs-you'

import { Runs, activityRows, headless, nameKept, placeName, type Unviewed, type Viewer } from '../live.ts'
import { PROGRAM, permissionModes, spaceRunFlags, type Active, type Recorded } from '../program.ts'
import { spawnPty } from '../pty.ts'
import { readPlaces, readSettings, startedForSpace, writeSettings, type NamedPlace } from '../record.ts'
import { SETTINGS, SPACE_RUN_YOURS } from '../settings.ts'

/**
 * "Permission mode for runs that spaces start" (`spaceRunMode`): a conversation Kehikot starts for a space runs in the
 * mode the person chose for those; one the person opens never does; one that only reads stays held to reading. And a
 * run waiting on a permission question says what it waits for.
 *
 * The real `Runs` and the real `program.ts`, running the stand-in `claude` (test/stand-in/claude), never the real
 * one: `STANDIN_RUNS` writes down every command line that held a conversation.
 */

const made: string[] = []
const dir = (name: string) => {
  const one = realpathSync(mkdtempSync(join(tmpdir(), `kehikko-claude-mode-${name}-`)))
  made.push(one)
  return one
}
afterAll(() => {
  for (const one of made) rmSync(one, { recursive: true, force: true })
})

const NAMES = ['PATH', 'CLAUDE_CONFIG_DIR', 'STANDIN_BG', 'STANDIN_TRUST', 'STANDIN_RUNS', 'STANDIN_NOAUTO'] as const
const had = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]))
const opened: Runs[] = []
afterEach(() => {
  for (const runs of opened.splice(0)) runs.endAll()
  /* The background sessions the stand-in started: their processes, by the pid files it keeps. */
  const sessions = join(process.env.CLAUDE_CONFIG_DIR ?? '', 'sessions')
  if (process.env.CLAUDE_CONFIG_DIR && existsSync(sessions)) {
    for (const file of readdirSync(sessions)) {
      const pid = Number(file.replace(/\.json$/, ''))
      try {
        if (Number.isSafeInteger(pid) && pid > 1) process.kill(pid)
      } catch {
        /* Gone already. */
      }
    }
  }
  for (const name of NAMES) {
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

const PLACE: NamedPlace = { epic: 'thesis', parts: [], kehikko: null }

/** A trusted folder, a stand-in Claude Code that runs sessions in the background, and a module. */
function machine(options: { noAuto?: boolean } = {}) {
  const bin = dir('bin')
  copyFileSync(join(import.meta.dir, 'stand-in', 'claude'), join(bin, 'claude'))
  chmodSync(join(bin, 'claude'), 0o755)
  const config = dir('config')
  const runsFile = join(dir('runs'), 'runs')
  process.env.PATH = `${bin}${delimiter}${had.PATH ?? ''}`
  process.env.CLAUDE_CONFIG_DIR = config
  process.env.STANDIN_BG = '1'
  process.env.STANDIN_RUNS = runsFile
  delete process.env.STANDIN_TRUST
  if (options.noAuto) process.env.STANDIN_NOAUTO = '1'
  else delete process.env.STANDIN_NOAUTO
  const project = dir('project')
  const runs = new Runs({
    program: PROGRAM,
    heldWait: 0,
    every: null,
    watchEvery: null,
    meterEvery: null,
    grace: 10,
    screen: headless,
    doors: async () => null,
    place: async () => null,
    configBase: config,
    spawn: (file, args, asked) => spawnPty(file, args, { name: 'xterm-256color', ...asked }),
  })
  opened.push(runs)
  const lines = (): string[] => (existsSync(runsFile) ? readFileSync(runsFile, 'utf8').split('\n').filter(Boolean) : [])
  return {
    project,
    runs,
    lines,
    /** A conversation Kehikot starts for a space (`agent.tasks`'s `start`). */
    task: async (prepare = false) => {
      const said = await runs.startTask(project, PLACE, 'Do the part.', 'Part', undefined, undefined, prepare)
      expect(said).toMatchObject({ ok: true })
      await until(() => lines().length > 0)
      return { session: (said as { session: string }).session, line: lines().at(-1)! }
    },
    /** A new conversation the person opens in the container. */
    person: async () => {
      const viewer: Viewer = { output() {}, say() {}, close() {} }
      await runs.open({ what: 'session', projectPath: project, place: PLACE, session: null, cols: 80, rows: 24 }, viewer)
      await until(() => lines().length > 0)
      return lines().at(-1)!
    },
  }
}

const modeIn = (line: string): string | null => /--permission-mode (\S+)/.exec(line)?.[1] ?? null

describe('the setting', () => {
  test('declared as the person’s choice of the modes this module offers, auto by default, never bypassPermissions', () => {
    const field = SETTINGS.find((one) => one.key === 'spaceRunMode')!
    expect(field).toMatchObject({ label: 'Permission mode for runs that spaces start', type: 'choice', default: 'auto', scope: 'project', personOnly: true })
    expect(field.choices!.map((one) => one.value)).toEqual([SPACE_RUN_YOURS, 'auto', 'acceptEdits'])
    /* Each choice says what it lets a run do without asking; accept edits says plainly that it still stalls. */
    expect(field.choices!.find((one) => one.value === 'auto')!.label).toMatch(/without asking/)
    expect(field.choices!.find((one) => one.value === 'acceptEdits')!.label).toMatch(/asks before shell commands, so it stalls/)
    expect(field.description).toMatch(/never for ones you open/)
    expect(JSON.stringify(field)).not.toContain('bypass')
  })

  test('round trip: auto with no file, then what the person chose; a mode not offered is refused, and one in the file is read as the default', () => {
    const project = dir('settings')
    expect(readSettings(project).spaceRunMode).toBe('auto')
    expect(writeSettings(project, { spaceRunMode: 'acceptEdits' }).ok).toBe(true)
    expect(readSettings(project).spaceRunMode).toBe('acceptEdits')
    expect(writeSettings(project, { spaceRunMode: SPACE_RUN_YOURS }).ok).toBe(true)
    expect(readSettings(project).spaceRunMode).toBe(SPACE_RUN_YOURS)
    const folders = () => null
    expect(agentSettingIssue(SETTINGS, 'spaceRunMode', 'auto', folders)).toBeNull()
    expect(agentSettingIssue(SETTINGS, 'spaceRunMode', 'bypassPermissions', folders)).not.toBeNull()
    /* A value the file holds that is not a choice is read as the default, never passed on. */
    writeSettings(project, { spaceRunMode: 'bypassPermissions' })
    expect(readSettings(project).spaceRunMode).toBe('auto')
  })
})

describe('the modes a copy takes', () => {
  test('read off its help, wrapped as the real one wraps it', () => {
    const help = [
      '  --permission-mode <mode>              Permission mode to use for the session',
      '                                        (choices: "acceptEdits", "auto",',
      '                                        "bypassPermissions", "manual",',
      '                                        "dontAsk", "plan")',
      '  --permission-prompts <target>         Who answers permission prompts with',
    ].join('\n')
    expect(permissionModes(help)).toEqual(['acceptEdits', 'auto', 'bypassPermissions', 'manual', 'dontAsk', 'plan'])
    expect(permissionModes('Usage: claude [options]')).toEqual([])
  })

  test('the flag for a mode the copy lists; nothing for one it does not, and never bypassPermissions', () => {
    const able = { modes: ['acceptEdits', 'auto', 'bypassPermissions', 'plan'] }
    expect(spaceRunFlags('auto', able)).toEqual(['--permission-mode', 'auto'])
    expect(spaceRunFlags('acceptEdits', able)).toEqual(['--permission-mode', 'acceptEdits'])
    expect(spaceRunFlags('auto', { modes: ['acceptEdits', 'default', 'plan'] })).toEqual([])
    expect(spaceRunFlags('bypassPermissions', able)).toEqual([])
    expect(spaceRunFlags(SPACE_RUN_YOURS, able)).toEqual([])
  })
})

describe('which runs get it', () => {
  test('a run started for a space is run in auto mode by default, and the record says it was started for a space', async () => {
    const m = machine()
    const { session, line } = await m.task()
    expect(line.startsWith('--bg ')).toBe(true)
    expect(modeIn(line)).toBe('auto')
    expect(startedForSpace(m.project, session)).toBe(true)
  }, 20_000)

  test('a conversation the person opens never gets it', async () => {
    const m = machine()
    const line = await m.person()
    expect(line.startsWith('--bg ')).toBe(true)
    expect(modeIn(line)).toBeNull()
    const read = readPlaces(m.project)
    expect(read.ok && Object.values(read.value.sessions).some((one) => one.task)).toBe(false)
  }, 20_000)

  test('a run that only reads stays held to reading: plan mode, and not the mode for spaces', async () => {
    const m = machine()
    const { line } = await m.task(true)
    expect(modeIn(line)).toBe('plan')
    expect(line.match(/--permission-mode/g)).toHaveLength(1)
    expect(line).toContain('--disallowedTools=')
  }, 20_000)

  test('the person’s choice is what is passed: accept edits, or nothing for their own default', async () => {
    const m = machine()
    writeSettings(m.project, { spaceRunMode: 'acceptEdits' })
    expect(modeIn((await m.task()).line)).toBe('acceptEdits')
    writeSettings(m.project, { spaceRunMode: SPACE_RUN_YOURS })
    expect(modeIn((await m.task()).line)).toBeNull()
  }, 20_000)

  test('a copy that does not list auto mode runs it in the person’s own default rather than not at all', async () => {
    const m = machine({ noAuto: true })
    const { line } = await m.task()
    expect(modeIn(line)).toBeNull()
  }, 20_000)
})

describe('a run waiting on a permission question', () => {
  const SESSION = '22222222-2222-4222-8222-222222222222'
  const waiting = (): Unviewed => ({ session: SESSION, projectPath: '/p', at: PLACE, label: 'Part', started: 1, state: 'needs-you', since: 5, turned: true })

  test('says what it waits for, from its plugin’s hook, and offers to go to it', () => {
    const asking = new Map([[SESSION, { permission: { tool: 'Bash', command: 'git status' } }]])
    const [row] = activityRows([], null, [waiting()], [], new Map(), new Map(), asking)
    expect(row).toMatchObject({ id: SESSION, state: 'attention', detail: 'waiting for your permission to use Bash: git status' })
    expect(row!.question).toEqual({ text: 'waiting for your permission to use Bash: git status', to: { module: 'kehikot.claude', session: SESSION } })
  })

  test('with nothing heard, it says it can’t tell, and asks nothing', () => {
    const [row] = activityRows([], null, [waiting()])
    expect(row).toMatchObject({ state: 'attention', detail: CANT_TELL })
    expect(row!.question).toBeUndefined()
  })
})

describe('what a run started for a space is called', () => {
  const BRIEF = 'Started by the conversation of your parent space Root, the root space: Claude baea1027 (module kehikot.claude).'
  /** The private steps the watch takes, taken by hand: a project known, what Claude Code's record says, and what it lists as running. */
  interface Steps {
    know(project: string): void
    learn(known: Recorded): void
    see(running: { known: true; active: Partial<Active>[] }): Promise<void>
  }

  test('the title it was started with, on its Inbox line, after this module restarted: not its brief’s first line, nor a title Claude Code writes', async () => {
    const m = machine()
    const { session } = await m.task()
    /* Another process of this module, which did not start it: it has the project's record, and the program's. */
    const { runs } = machine()
    const steps = runs as unknown as Steps
    const called = async () => {
      await steps.see({ known: true, active: [{ session, kind: 'background', state: 'working', status: 'busy', name: placeName(m.project, PLACE), cwd: m.project }] })
      return runs.activity(m.project).find((row) => row.id === session)?.label
    }
    steps.learn({ id: session, label: BRIEF, firstPrompt: BRIEF, lastActive: 1 })
    steps.know(m.project)
    expect(await called()).toBe('Part')
    steps.learn({ id: session, label: 'Do a part', title: 'Do a part', firstPrompt: BRIEF, lastActive: 2 })
    expect(await called()).toBe('Part')
  }, 20_000)

  test('kept in the record from the moment it starts', async () => {
    const m = machine()
    const { session } = await m.task()
    const read = readPlaces(m.project)
    expect(read.ok && read.value.sessions[session]?.title).toBe('Part')
  }, 20_000)

  test('a name the person gave it stands; its first prompt and its program’s title do not', () => {
    expect(nameKept({ label: 'My name', firstPrompt: BRIEF }, 'Part')).toBe('My name')
    expect(nameKept({ label: BRIEF, firstPrompt: BRIEF }, 'Part')).toBe('Part')
    expect(nameKept({ label: 'Do a part', title: 'Do a part', firstPrompt: BRIEF }, 'Part')).toBe('Part')
    expect(nameKept({ label: BRIEF, firstPrompt: BRIEF }, undefined)).toBe(BRIEF)
    expect(nameKept(undefined, 'Part')).toBe('Part')
  })
})
