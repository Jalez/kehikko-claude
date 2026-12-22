import { afterAll } from 'bun:test'
import { copyFileSync, chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

import { agentConformanceSteps } from 'kehikot-module-protocol/testing'

import { answer } from '../doors.ts'
import { HOST_DOOR, START_PATH } from '../hostServices.ts'
import { freshToken } from '../doorConfig.ts'
import { here, type HereNeeds } from '../here.ts'
import { Runs, deliveryOf, headless, theRuns } from '../live.ts'
import { ID, MANIFEST } from '../manifest.ts'
import { placeKey } from '../place.ts'
import { PROGRAM, type Active, type Program } from '../program.ts'
import { assign, flushRecord, tokenFor } from '../record.ts'

/**
 * The shared agent-module conformance (protocol 2.96.0): messaging is the host's, and this module
 * proves which conversation is calling, delivers, and places a conversation started outside Kehikot
 * (`/kehikot-here`) with a key it can message with.
 *
 * And (protocol 2.99.0) the END-TO-END proof of `agent.tasks`, with no fake provider anywhere on the
 * module's side: the host's request goes through this module's real door (`HOST_DOOR`: the vouch round
 * trip to the stand-in host, the body, `startTask`), the real `Runs` and the real `program.ts`, which
 * runs a stand-in `claude` (test/stand-in/claude) whose `--bg` takes 20 s to boot. `start` must answer
 * within a second, accepting; a stand-in that fails must reach the host as `tasks.report` failed, with
 * why; one that boots must reach it as started, naming the conversation `agents --json` listed. Every
 * adopt that failed with "did not answer within 8 s" fails here first.
 */

const made: string[] = []
const dir = () => {
  const one = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-claude-conformance-')))
  made.push(one)
  return one
}

/**
 * The stand-in `claude` on PATH for a start, in a folder of its own (a new path, so `supports` asks
 * it afresh), able to run a session in the background and taking `bootMs` to boot it. The undo puts
 * the environment back and ends every background process the stand-in left.
 */
function standIn(behaviour: { bootMs: number; fails?: boolean }): () => void {
  const bin = dir()
  copyFileSync(join(import.meta.dir, '..', 'test', 'stand-in', 'claude'), join(bin, 'claude'))
  chmodSync(join(bin, 'claude'), 0o755)
  const had = { PATH: process.env.PATH, STANDIN_BG: process.env.STANDIN_BG, STANDIN_BOOT_MS: process.env.STANDIN_BOOT_MS, STANDIN_BOOT_FAILS: process.env.STANDIN_BOOT_FAILS, STANDIN_RUNS: process.env.STANDIN_RUNS, STANDIN_WHERE: process.env.STANDIN_WHERE }
  process.env.PATH = `${bin}${delimiter}${process.env.PATH ?? ''}`
  process.env.STANDIN_RUNS = RUNS
  process.env.STANDIN_WHERE = WHERE
  process.env.STANDIN_BG = '1'
  process.env.STANDIN_BOOT_MS = String(behaviour.bootMs)
  if (behaviour.fails) process.env.STANDIN_BOOT_FAILS = '1'
  else delete process.env.STANDIN_BOOT_FAILS
  return () => {
    for (const [name, value] of Object.entries(had)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    /* The background sessions the stand-in started: their processes, by the pid files it keeps. */
    const sessions = join(process.env.CLAUDE_CONFIG_DIR ?? '', 'sessions')
    if (existsSync(sessions)) {
      for (const file of readdirSync(sessions)) {
        const pid = Number(file.replace(/\.json$/, ''))
        try {
          if (Number.isSafeInteger(pid) && pid > 1) process.kill(pid)
        } catch {
          /* Gone already. */
        }
      }
    }
  }
}

/** Every run of the stand-in that held a conversation, one line of its arguments each (protocol 2.126.0). */
const RUNS = join(dir(), 'runs')
/** Where each of those runs was (protocol 2.117.0): its working folder and the GIT_CEILING_DIRECTORIES it saw. */
const WHERE = join(dir(), 'where')
const ran = () =>
  (existsSync(WHERE) ? readFileSync(WHERE, 'utf8').split('\n').filter(Boolean) : []).map((line) => {
    const [cwd = '', ceiling = ''] = line.split('\t')
    return { cwd, ceiling: ceiling || null }
  })
const runLines = (): string[] => (existsSync(RUNS) ? readFileSync(RUNS, 'utf8').split('\n').filter(Boolean) : [])
/** Held to reading, by Claude Code's own measure: plan mode, and every tool that changes something refused. */
/* Named here, not read from program.ts: the measure is Claude Code's tools, not the module's own list. */
const WRITING_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash', 'ExitPlanMode']
const heldToReading = (line: string): boolean => {
  const denied = /--disallowedTools=(\S+)/.exec(line)?.[1]?.split(',') ?? []
  return line.includes('--permission-mode plan') && WRITING_TOOLS.every((tool) => denied.includes(tool))
}

/** Stop the stand-in's background process of one conversation, so the next open runs the program again for it. */
function asleep(conversation: string): void {
  const sessions = join(process.env.CLAUDE_CONFIG_DIR ?? '', 'sessions')
  if (!existsSync(sessions)) return
  for (const file of readdirSync(sessions)) {
    if (!readFileSync(join(sessions, file), 'utf8').includes(conversation)) continue
    try {
      process.kill(Number(file.replace(/\.json$/, '')))
    } catch {
      /* Gone already. */
    }
  }
}

/** git in the test project only: no config of the person's, a test's own name. */
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid' }
function git(cwd: string, ...args: string[]): void {
  const done = Bun.spawnSync(['git', ...args], { cwd, env: GIT_ENV })
  if (done.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${done.stderr.toString()}`)
}

/** Run the program again for a conversation started here once its process is gone, as opening it does: or why it would not. */
async function resumeAsleep(conversation: string): Promise<{ ok: true } | { ok: false; why: string }> {
  asleep(conversation)
  /* Its loop ends at its next second. */
  await Bun.sleep(1500)
  const runs = theRuns()
  const at = runs.taskAt(conversation)
  if (!at) return { ok: false, why: 'This module started no such conversation.' }
  const run = await (runs as unknown as { start(path: string, id: string, asked: unknown): Promise<{ code?: number; why?: string }> }).start(at.projectPath, conversation, {
    what: 'session',
    projectPath: at.projectPath,
    projectId: null,
    place: at.place,
    session: conversation,
    unwatched: true,
    cols: 120,
    rows: 40,
  })
  return 'code' in run ? { ok: false, why: run.why ?? 'it would not resume' } : { ok: true }
}

/** A request from the host to `start`, through this module's real door. */
async function startThroughTheDoor(body: unknown, headers: Record<string, string>): Promise<{ status: number; body: unknown }> {
  const url = new URL(`http://127.0.0.1:1${START_PATH}`)
  const said = await HOST_DOOR(new Request(url, { method: 'POST', headers, body: JSON.stringify(body) }), { url } as never)
  if (!said) return { status: 404, body: null }
  return { status: said.status, body: await said.json().catch(() => null) }
}

const OUTSIDE = '44444444-4444-4444-8444-444444444444'
const LAUNCHED = '55555555-5555-4555-8555-555555555555'
const WRITING = { epic: 'thesis', parts: [], kehikko: { key: 'k1a2b3c4' }, kehikkoName: 'writing' }

/**
 * The shared conformance's steps (`agent-conformance.feature`, protocol 2.200.0), with the options this module's
 * conformance test passed `expectAgentConformance`. Nothing is made until the first scenario needs it.
 */
export const conformanceSteps = agentConformanceSteps(async () => {
  const project = dir()
  /* A repository, for the worktrees a task is sent to (protocol 2.117.0). */
  git(project, 'init', '-q', '-b', 'main')
  git(project, 'commit', '-q', '--allow-empty', '-m', 'start')
  let worktrees = 0
  const running: Active[] = [{ session: OUTSIDE, kind: 'interactive', called: 'interactive', handle: null, pid: 4242, cwd: project, startedAt: 1, name: '' }]
  const program: Program = {
    ...PROGRAM,
    find: () => ({ file: '/fake/bin/claude', looked: ['/fake/bin'], usual: [] }),
    supports: async () => ({ ok: true, missing: null, tells: false, lists: true, names: false, configures: false, plugins: false }),
    active: async () => ({ known: true, active: running }),
  }
  const runs = new Runs({ program, spawn: () => { throw new Error('nothing is started here') }, screen: headless, every: null, watchEvery: null })
  runs.feeds('page-conformance')
  runs.show('page-conformance', { projectPath: project, key: placeKey(WRITING), place: WRITING, onScreen: true })
  const needs: HereNeeds = {
    program,
    showingIn: (path) => runs.showingIn(path),
    knownProjects: () => [project],
    hostHas: async (folder) => folder === project,
    told: (path, assigned) => runs.told(path, assigned),
  }
  return {
    manifest: MANIFEST,
    door: (method, path, query, body) => answer(method, path, query, body, null),
    project,
    adopt: async () => ({ said: await here(OUTSIDE, '', needs), conversation: OUTSIDE }),
    launched: async (host) => {
      const placed = assign(project, { ...WRITING, epic: 'launched' }, LAUNCHED, { own: false })
      if (!placed.ok) throw new Error(placed.error)
      const token = tokenFor(project, LAUNCHED, freshToken)!
      host.issued.set(token, { module: ID, project })
      return { token }
    },
    /* An idle module asks the host nothing on a clock (protocol 2.103.0): the module's own delivery loop, on its own
       timer, with one own idle session and no message waiting; after its first look, the host is asked no more. */
    idle: async (host) => {
      /*
       * The module's own loop (`theRuns` starts it) is paused for the window. It still lists the conversations the earlier
       * steps started, whose keys this stand-in host never answers, and asks about them on the protocol's retry backoff
       * (10 s, 20 s, …). Whenever exactly one of them was due, that ask was a `messages.read` and landed in the window:
       * not this idle session's, and not a clock. On a loaded runner it did, and the check failed.
       */
      const real = theRuns().delivery
      real?.stop?.()
      const id = '66666666-6666-4666-8666-666666666666'
      const placed = assign(project, { ...WRITING, epic: 'idle' }, id, { own: false })
      if (!placed.ok) throw new Error(placed.error)
      const token = tokenFor(project, id, freshToken)!
      host.issued.set(token, { module: ID, project })
      const delivery = deliveryOf(runs, () => {}, () => [{ key: id, token, own: true, state: 'idle', wake: true, act: false }])
      await delivery.look()
      delivery.start()
      return () => {
        delivery.stop()
        real?.start?.()
      }
    },
    tasks: {
      start: startThroughTheDoor,
      program: async (behaviour) => standIn(behaviour),
      /* Protocol 2.126.0: a conversation that only reads is run in plan mode with the changing tools refused, started or resumed. */
      prepare: {
        held: () => runLines().map(heldToReading),
        resume: resumeAsleep,
      },
      /* Protocol 2.117.0: run in the worktree it is sent, with git kept there, started and resumed. */
      folder: {
        worktree: async (where) => {
          worktrees += 1
          const branch = `space-${worktrees}`
          const folder = where === 'inside' ? join(project, `wt-${worktrees}`) : join(dir(), `wt-${worktrees}`)
          git(project, 'worktree', 'add', '-q', '-b', branch, folder)
          const real = realpathSync(folder)
          /* Asked more than once (and after the folder is put back empty): its files go, and git forgets it. */
          const remove = () => {
            rmSync(real, { recursive: true, force: true })
            git(project, 'worktree', 'prune')
          }
          return { folder: real, branch, remove }
        },
        ran,
        resume: resumeAsleep,
      },
    },
  }
})

/** What the conformance's run needs around it: the folders it made go, and this module's doors on a port (when it has any). */
export function conformanceHooks(): void {
  afterAll(async () => {
    await Promise.all(made.map(project => theRuns().recovered(project)))
    await flushRecord()
    for (const one of made) rmSync(one, { recursive: true, force: true })
  })
}
