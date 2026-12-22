import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { HOST_CALLER, SERVICE_CALLER_HEADER, SERVICE_PASS_HEADER, placedGuardsSchema } from 'kehikot-module-protocol'
import { doorUrl, doorsFetch, mintLaunchSecret } from 'kehikot-module-protocol/serve'
import { AgentBench } from 'kehikot-module-protocol/testing'

import { guard } from '../context.ts'
import { freshToken, writeConfig, type SessionDoor } from '../doorConfig.ts'
import { BUILD, MANIFEST, MOST_READ, TICKET, answer, ours, stream } from '../doors.ts'
import { BRING_PATH, FIND_PATH, HOST_DOOR } from '../hostServices.ts'
import { here, type HereNeeds } from '../here.ts'
import { Runs, theRuns, headless } from '../live.ts'
import { ID } from '../manifest.ts'
import { placeKey } from '../place.ts'
import { PROGRAM, recordDirs, type Active, type Program } from '../program.ts'
import { assign, flushRecord, homeOf, readPlaces, tokenFor, type NamedPlace } from '../record.ts'

/**
 * The world of the security scenarios (`@world:security`): the real module's doors as its server mounts them
 * (`serve.ts`: the protocol's doors over `answer`, and `HOST_DOOR` before them), its `/kehikot-here`, its guard hook
 * and the doors file it writes for a session; a stand-in Kehikot of the protocol's (`AgentBench`: a host on
 * 127.0.0.1 that issues keys, mints passes and answers messages only for what the module's record still places);
 * and a temporary project that is a git repository with a worktree beside it.
 *
 * Conversations are named by title in the sentences; this keeps which id and key each one is.
 */

const KEHIKKO = { key: 'k1a2b3c4' }
/** Where the module's server is asked, and the host whose doors a conversation is handed. */
const MODULE_ORIGIN = 'http://127.0.0.1:8010'
const HOST_ORIGIN = 'http://127.0.0.1:4170'

/** The guard a module like Worktrees places on a kehikko (protocol 2.78.0): no edit in a main checkout. */
const WORKTREES_GUARD = (why: string) =>
  placedGuardsSchema.parse([{ module: 'kehikot.worktrees', name: 'Worktrees', guard: { id: 'main-checkout', tool: 'edit', match: { checkouts: ['main'] }, action: 'deny', why } }])

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid' }
function git(cwd: string, ...args: string[]): void {
  const done = Bun.spawnSync(['git', ...args], { cwd, env: GIT_ENV })
  if (done.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${done.stderr.toString()}`)
}

export interface Said {
  status: number
  text: string
}

export class SecurityWorld {
  readonly project: string
  private readonly made: string[] = []
  private readonly undo: (() => unknown)[] = []
  private readonly ids = new Map<string, string>()
  private readonly keys = new Map<string, string>()
  private readonly running: Active[] = []
  private readonly program: Program
  private readonly runs: Runs
  private bench: AgentBench | null = null
  private secret: string | null = null
  private n = 0
  /** What the last ask was answered. */
  said: Said | null = null
  /** The doors file the module wrote for a conversation. */
  doorsFile: string | null = null
  /** The guards Kehikot says are placed on the conversation's kehikko. */
  private guards: ReturnType<typeof WORKTREES_GUARD> = []
  /** The project's worktrees, by name. */
  private readonly worktrees = new Map<string, string>()

  constructor() {
    this.project = this.dir('project')
    const running = this.running
    /* Claude Code that can be asked what runs (`claude agents --json`): what it lists is all `/kehikot-here` believes. */
    this.program = {
      ...PROGRAM,
      find: () => ({ file: '/fake/bin/claude', looked: ['/fake/bin'], usual: [] }),
      supports: async () => ({ ok: true, missing: null, tells: false, lists: true, names: false, configures: false, plugins: false }),
      active: async () => ({ known: true, active: running }),
    }
    this.runs = new Runs({ program: this.program, spawn: () => { throw new Error('nothing is started here') }, screen: headless, every: null, watchEvery: null })
  }

  private dir(what: string): string {
    const one = realpathSync(mkdtempSync(join(tmpdir(), `kehikko-claude-security-${what}-`)))
    this.made.push(one)
    return one
  }

  private place(space: string): NamedPlace {
    return { epic: space.toLowerCase(), parts: [], kehikko: KEHIKKO, kehikkoName: 'Development' }
  }

  /** A conversation of the project's, with its record where Claude Code keeps one. */
  private conversation(title: string): string {
    this.n += 1
    const id = `${String(this.n).padStart(8, '0')}-0000-4000-8000-${'0'.repeat(11)}${this.n % 10}`
    this.ids.set(title, id)
    const folder = recordDirs(this.project)[0]!
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, `${id}.jsonl`), `${JSON.stringify({ type: 'user', sessionId: id, cwd: this.project, timestamp: new Date().toISOString(), message: { role: 'user', content: title } })}\n`)
    return id
  }

  id(title: string): string {
    const id = this.ids.get(title)
    if (!id) throw new Error(`no conversation is called ${JSON.stringify(title)} here`)
    return id
  }

  /** The stand-in Kehikot, the only host the module can reach while the scenario runs. */
  private async host(): Promise<AgentBench> {
    if (this.bench) return this.bench
    const door = (method: string, path: string, query: URLSearchParams, body: Record<string, unknown> | null) => answer(method, path, query, body, null)
    this.bench = await AgentBench.open({ manifest: MANIFEST, door, project: this.project } as never)
    return this.bench
  }

  // ------------------------------------------------------------------ the launch key

  kehikotStartsWithKey(): void {
    this.secret = mintLaunchSecret()
    const had = process.env.KEHIKOT_LAUNCH_SECRET
    process.env.KEHIKOT_LAUNCH_SECRET = this.secret
    this.undo.push(() => {
      if (had === undefined) delete process.env.KEHIKOT_LAUNCH_SECRET
      else process.env.KEHIKOT_LAUNCH_SECRET = had
    })
  }

  /** A request to the module's server, mounted as `serve.ts` mounts it: the host's services first, then the doors. */
  private async server(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const before = await HOST_DOOR(request.clone(), { url } as never)
    if (before) return before
    const doors = doorsFetch({ manifest: MANIFEST, answer, stream, build: BUILD, page: { title: 'Claude', ticket: TICKET }, maxBodyBytes: MOST_READ, ours })
    return (await doors(request)) ?? new Response('not found', { status: 404 })
  }

  async asksForTools(withKey: boolean): Promise<void> {
    const headers: Record<string, string> = { 'content-type': 'application/json', ...(withKey && this.secret ? { authorization: `Bearer ${this.secret}` } : {}) }
    const response = await this.server(new Request(new URL('/mcp', MODULE_ORIGIN), { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) }))
    this.said = { status: response.status, text: await response.text() }
  }

  /** The doors Kehikot hands a conversation, as the module writes them for Claude Code to start with. */
  async writesDoors(): Promise<void> {
    const doors: SessionDoor[] = [{ module: 'kehikot.notes', name: 'notes', url: doorUrl(HOST_ORIGIN, 'kehikot.notes', 't'.repeat(22)), transport: 'http' }]
    this.doorsFile = await writeConfig(doors, this.dir('config'))
  }

  doorsCarryKey(): void {
    const written = JSON.parse(readFileSync(this.doorsFile!, 'utf8')) as { mcpServers: Record<string, { headers?: Record<string, string> }> }
    const servers = Object.entries(written.mcpServers)
    if (!servers.length) throw new Error('the doors file names no door')
    for (const [name, server] of servers) {
      if (server.headers?.Authorization !== `Bearer ${this.secret}`) throw new Error(`the door ${name} does not carry the launch key: ${JSON.stringify(server.headers ?? null)}`)
    }
  }

  doorsOnlyThePersons(): void {
    const file = statSync(this.doorsFile!).mode & 0o777
    const folder = statSync(join(this.doorsFile!, '..')).mode & 0o777
    if (file !== 0o600 || folder !== 0o700) throw new Error(`the doors file is ${file.toString(8)} in a folder ${folder.toString(8)}, not 600 in 700`)
  }

  // ------------------------------------------------------------------ Kehikot's services: find and bring

  unplaced(title: string): void {
    this.conversation(title)
  }

  placedIn(title: string, space: string): void {
    const id = this.conversation(title)
    const written = assign(this.project, this.place(space), id, { own: true })
    if (!written.ok) throw new Error(written.error)
  }

  /** `bring` through the module's door: `as` is who calls, and with what pass. */
  async brings(title: string, space: string, as: 'nobody' | 'another module' | 'an unminted pass' | 'Kehikot'): Promise<void> {
    const host = await this.host()
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (as === 'another module') Object.assign(headers, { [SERVICE_CALLER_HEADER]: 'kehikot.queue', [SERVICE_PASS_HEADER]: host.host.mintPass() })
    if (as === 'an unminted pass') Object.assign(headers, { [SERVICE_CALLER_HEADER]: HOST_CALLER, [SERVICE_PASS_HEADER]: 'q'.repeat(40) })
    if (as === 'Kehikot') Object.assign(headers, { [SERVICE_CALLER_HEADER]: HOST_CALLER, [SERVICE_PASS_HEADER]: host.host.mintPass() })
    const to = { epic: space.toLowerCase(), parts: [], kehikko: KEHIKKO.key }
    const url = new URL(`http://127.0.0.1:8010${BRING_PATH}`)
    const response = await HOST_DOOR(new Request(url, { method: 'POST', headers, body: JSON.stringify({ project: this.project, session: this.id(title), to, from: null }) }), { url } as never)
    this.said = response ? { status: response.status, text: await response.text() } : { status: 404, text: '' }
  }

  async finds(as: 'nobody' | 'Kehikot'): Promise<void> {
    const host = await this.host()
    const headers: Record<string, string> = { 'content-type': 'application/json', ...(as === 'Kehikot' ? { [SERVICE_CALLER_HEADER]: HOST_CALLER, [SERVICE_PASS_HEADER]: host.host.mintPass() } : {}) }
    const url = new URL(`http://127.0.0.1:8010${FIND_PATH}`)
    const response = await HOST_DOOR(new Request(url, { method: 'POST', headers, body: JSON.stringify({ project: this.project, refs: ['#9'] }) }), { url } as never)
    this.said = response ? { status: response.status, text: await response.text() } : { status: 404, text: '' }
  }

  async filedUnder(title: string): Promise<string | null> {
    await flushRecord()
    if (!existsSync(join(this.project, '.kehikot'))) return null
    const read = readPlaces(this.project)
    if (!read.ok) throw new Error(read.error)
    const home = homeOf(read.value, this.id(title))
    if (home === null) return null
    for (const space of ['Auth', 'Docs', 'Billing']) if (placeKey(this.place(space)) === home) return space
    return home
  }

  // ------------------------------------------------------------------ /kehikot-here

  private hereNeeds(holds: boolean): HereNeeds {
    return {
      program: this.program,
      showingIn: (path) => this.runs.showingIn(path),
      knownProjects: () => [this.project],
      hostHas: async (folder) => holds && folder === this.project,
      told: (path, assigned) => this.runs.told(path, assigned),
    }
  }

  /** A conversation id nothing has seen: Claude Code does not list it, and no project has its record. */
  stranger(title: string): void {
    this.n += 1
    this.ids.set(title, `${String(this.n).padStart(8, '0')}-0000-4000-8000-${'0'.repeat(11)}${this.n % 10}`)
  }

  /** The person has `space` on screen in a Claude container. */
  onScreen(space: string): void {
    const page = `page-${++this.n}-security`
    this.runs.feeds(page)
    this.runs.show(page, { projectPath: this.project, key: placeKey(this.place(space)), place: this.place(space), onScreen: true })
  }

  /** A conversation Claude Code says runs now, in `folder` ('the project' or a folder of its own). */
  runsIn(title: string, folder: 'the project' | 'elsewhere'): void {
    const id = this.conversation(title)
    const cwd = folder === 'the project' ? this.project : this.dir('elsewhere')
    this.running.push({ session: id, kind: 'interactive', called: 'interactive', handle: null, pid: 4000 + this.n, cwd, startedAt: 1, name: title })
  }

  /** `/kehikot-here` typed in it; `holds` is whether Kehikot holds the conversation's folder as a project. */
  async typesHere(title: string, holds = true): Promise<void> {
    this.said = { status: 200, text: await here(this.id(title), '', this.hereNeeds(holds)) }
  }

  // ------------------------------------------------------------------ messaging

  /** A conversation the module launched at the space: its key is on its own door's URL, and issued to Kehikot. */
  async launchedIn(title: string, space: string): Promise<void> {
    const host = await this.host()
    const id = this.conversation(title)
    const written = assign(this.project, this.place(space), id, { own: false })
    if (!written.ok) throw new Error(written.error)
    const token = tokenFor(this.project, id, freshToken)
    if (!token) throw new Error('no key was given')
    host.host.issued.set(token, { module: ID, project: this.project })
    this.keys.set(title, token)
  }

  /** `send_message` through its own door, giving `other`'s key as `placeToken`. */
  async sendsWithKeyOf(title: string, other: string): Promise<void> {
    const host = await this.host()
    await host.call(this.keys.get(title)!, 'send_message', { body: 'hello', placeToken: this.keys.get(other)! })
    this.said = { status: host.answer?.isError ? 400 : 200, text: host.answer?.text ?? '' }
  }

  sentAs(): string | null {
    const sends = this.bench?.host.asked.filter((one) => one.method === 'messages.send') ?? []
    const token = sends.at(-1)?.params.token
    for (const [title, key] of this.keys) if (key === token) return title
    return token === undefined ? null : String(token)
  }

  // ------------------------------------------------------------------ edit guards

  /** The project is a git repository on main, with a linked worktree beside it. */
  repository(worktree: string): void {
    git(this.project, 'init', '-q', '-b', 'main')
    git(this.project, 'commit', '-q', '--allow-empty', '-m', 'start')
    const folder = join(this.dir('worktrees'), worktree)
    git(this.project, 'worktree', 'add', '-q', '-b', worktree, folder)
    this.worktrees.set(worktree, realpathSync(folder))
  }

  guardedBy(why: string): void {
    this.guards = WORKTREES_GUARD(why)
  }

  /** A conversation the module started at the space, with its token: what the guard hook carries. */
  startedIn(title: string, space: string): void {
    const id = this.conversation(title)
    const written = assign(this.project, this.place(space), id, { own: true })
    if (!written.ok) throw new Error(written.error)
    const token = tokenFor(this.project, id, freshToken)
    if (!token) throw new Error('no token was given')
    this.keys.set(title, token)
  }

  /** Where a file is: in the main checkout, in a worktree, or outside any checkout. */
  private fileIn(where: string, file: string): string {
    if (where === 'the main checkout') return join(this.project, file)
    if (where === 'outside any checkout') return join(this.dir('scratch'), file)
    const worktree = this.worktrees.get(where.replace(/^the worktree /, '').replace(/^"|"$/g, ''))
    if (!worktree) throw new Error(`no ${where} here`)
    return join(worktree, file)
  }

  /** Claude Code's PreToolUse hook for one edit, as `guard.sh` hands it to the module (`POST /api/guard`). */
  async edits(title: string, tool: string, file: string, where: string, relative = false): Promise<void> {
    const path = this.fileIn(where, file)
    const cwd = relative ? path.slice(0, -file.length - 1) : this.project
    const field = tool === 'NotebookEdit' ? 'notebook_path' : 'file_path'
    const input = { session_id: this.id(title), hook_event_name: 'PreToolUse', tool_name: tool, cwd, tool_input: { [field]: relative ? file : path, content: 'x' } }
    const token = this.keys.get(title)!
    const said = await guard(
      { session: this.id(title), token, input },
      {
        program: this.program,
        startedOf: (asked) => (asked === token ? { projectPath: this.project, projectId: null, place: this.place('Auth') } : null),
        host: async () => ({ doors: [], modules: [], absent: [], messages: null, guards: this.guards }) as never,
        keptGuards: () => null,
        keepGuards: () => {},
      },
    )
    this.said = { status: said && typeof said === 'object' && 'hookSpecificOutput' in said && 'permissionDecision' in said.hookSpecificOutput ? 403 : 200, text: said ? JSON.stringify(said) : '' }
  }

  async end(): Promise<void> {
    /* What the module holds is on disk before its project goes. */
    await this.bench?.close()
    await Promise.all([theRuns().recovered(this.project), this.runs.recovered(this.project)])
    await flushRecord()
    for (const one of this.undo.reverse()) await one()
    for (const one of this.made) rmSync(one, { recursive: true, force: true })
  }
}
