import { securityProgram, PrivateDoorsWorld, sessionDoor } from 'kehikot-agent-kit/behaviour/security-steps'
import { guardRepository } from './repositories.ts'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { doorUrl, doorsFetch, mintLaunchSecret } from 'kehikot-module-protocol/serve'
import { AgentBench } from 'kehikot-module-protocol/testing'

import { guard } from '../context.ts'
import { freshToken, writeConfig, type SessionDoor } from '../doorConfig.ts'
import { BUILD, MANIFEST, MOST_READ, TICKET, answer, ours, stream } from '../doors.ts'
import { BRING_PATH, FIND_PATH, HOST_DOOR } from '../hostServices.ts'
import { here } from '../here.ts'
import { Runs, theRuns, headless } from '../live.ts'
import { ID } from '../manifest.ts'
import { placeKey } from '../place.ts'
import { PROGRAM, recordDirs, type Active, type Program } from '../program.ts'
import { assign, flushRecord, homeOf, readPlaces, tokenFor } from '../record.ts'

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

export class SecurityWorld extends PrivateDoorsWorld {
  protected readonly running: Active[] = []
  private readonly program: Program
  protected readonly runs: Runs
  constructor() {
    super({
      folders: { prefix: 'kehikko-claude-security-', join, tmpdir, mkdtempSync, realpathSync, rmSync },
      before: (request, url) => HOST_DOOR(request, { url } as never),
      here: (id, holds) => here(id, '', this.placement(holds, this.program, this.runs)),
      doorsFetch, routes: { stream, build: BUILD, page: { title: 'Claude', ticket: TICKET }, maxBodyBytes: MOST_READ, ours },
      placeKey, guardModule: 'kehikot.worktrees', otherModule: 'kehikot.queue',
      bench: AgentBench, manifest: MANIFEST, answer,
      module: ID, origin: MODULE_ORIGIN, kehikko: KEHIKKO, env: process.env, secretName: 'KEHIKOT_LAUNCH_SECRET',
      mintLaunchSecret, join, guardRepository, assign, token: (project, id) => tokenFor(project, id, freshToken),
    }, { readFileSync, statSync })
    const running = this.running
    /* Claude Code that can be asked what runs (`claude agents --json`): what it lists is all `/kehikot-here` believes. */
    this.program = securityProgram(PROGRAM, '/fake/bin/claude', running)
    this.runs = new Runs({ program: this.program, spawn: () => { throw new Error('nothing is started here') }, screen: headless, every: null, watchEvery: null })
  }

  /** A conversation of the project's, with its record where Claude Code keeps one. */
  protected conversation(title: string): string {
    this.n += 1
    const id = `${String(this.n).padStart(8, '0')}-0000-4000-8000-${'0'.repeat(11)}${this.n % 10}`
    this.ids.set(title, id)
    const folder = recordDirs(this.project)[0]!
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, `${id}.jsonl`), `${JSON.stringify({ type: 'user', sessionId: id, cwd: this.project, timestamp: new Date().toISOString(), message: { role: 'user', content: title } })}\n`)
    return id
  }

  // ------------------------------------------------------------------ the launch key


  /** The doors Kehikot hands a conversation, as the module writes them for Claude Code to start with. */
  async writesDoors(): Promise<void> {
    const doors: SessionDoor[] = [sessionDoor('kehikot.notes', 'notes', doorUrl)]
    this.doorsFile = await writeConfig(doors, this.dir('config'))
  }

  // ------------------------------------------------------------------ Kehikot's services: find and bring

  unplaced(title: string): void {
    this.conversation(title)
  }

  /** `bring` through the module's door: `as` is who calls, and with what pass. */
  async brings(title: string, space: string, as: 'nobody' | 'another module' | 'an unminted pass' | 'Kehikot'): Promise<void> {
    const headers = await this.headers(as)
    const to = { epic: space.toLowerCase(), parts: [], kehikko: KEHIKKO.key }
    const url = new URL(`http://127.0.0.1:8010${BRING_PATH}`)
    const response = await HOST_DOOR(new Request(url, { method: 'POST', headers, body: JSON.stringify({ project: this.project, session: this.id(title), to, from: null }) }), { url } as never)
    this.said = response ? { status: response.status, text: await response.text() } : { status: 404, text: '' }
  }

  async finds(as: 'nobody' | 'Kehikot'): Promise<void> {
    const headers = await this.headers(as)
    const url = new URL(`http://127.0.0.1:8010${FIND_PATH}`)
    const response = await HOST_DOOR(new Request(url, { method: 'POST', headers, body: JSON.stringify({ project: this.project, refs: ['#9'] }) }), { url } as never)
    this.said = response ? { status: response.status, text: await response.text() } : { status: 404, text: '' }
  }

  async filedUnder(title: string): Promise<string | null> {
    await flushRecord()
    return this.filed(title, existsSync, readPlaces, homeOf)
  }

  // ------------------------------------------------------------------ /kehikot-here

  /** A conversation id nothing has seen: Claude Code does not list it, and no project has its record. */
  stranger(title: string): void {
    this.n += 1
    this.ids.set(title, `${String(this.n).padStart(8, '0')}-0000-4000-8000-${'0'.repeat(11)}${this.n % 10}`)
  }



  // ------------------------------------------------------------------ edit guards

  /** Claude Code's PreToolUse hook for one edit, as `guard.sh` hands it to the module (`POST /api/guard`). */
  async edits(title: string, tool: string, file: string, where: string, relative = false): Promise<void> {
    const path = this.fileIn(where, file)
    const cwd = relative ? path.slice(0, -file.length - 1) : this.project
    const field = tool === 'NotebookEdit' ? 'notebook_path' : 'file_path'
    const input = { session_id: this.id(title), hook_event_name: 'PreToolUse', tool_name: tool, cwd, tool_input: { [field]: relative ? file : path, content: 'x' } }
    const token = this.keys.get(title)!
    const said = await guard(
      { session: this.id(title), token, input },
      this.guardNeeds(token, this.program, async () => ({ doors: [], modules: [], absent: [], messages: null, guards: this.guards }) as never),
    )
    this.said = { status: said && typeof said === 'object' && 'hookSpecificOutput' in said && 'permissionDecision' in said.hookSpecificOutput ? 403 : 200, text: said ? JSON.stringify(said) : '' }
  }

  async end(): Promise<void> {
    /* What the module holds is on disk before its project goes. */
    await this.bench?.close()
    await Promise.all([theRuns().recovered(this.project), this.runs.recovered(this.project)])
    await flushRecord()
    for (const one of this.undo.reverse()) await one()
    this.removeFolders()
  }
}
