import { AttachmentWorld } from 'kehikot-agent-kit/behaviour/place-world'
import { change } from '../recordStorage.ts'
import { spyOn } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

import type { PlacesWorld } from 'kehikot-agent-kit/behaviour/places-steps'

import { answer, type Listing } from '../doors.ts'
import { here } from '../here.ts'
import { placeEntryFor, Runs, theRuns, TICKET, headless, recordRows } from '../live.ts'
import { placeKey } from '../place.ts'
import { PROGRAM, recordDirs, recordFile, type Active, type Program } from '../program.ts'
import { type Places, assign, byToken, follow, homeOf, born, flushRecord, markSession, readPlaces } from '../record.ts'
import { decide } from '../src/view/places.ts'

/**
 * The world of one scenario of `one-conversation.feature`: the real module — its doors (`answer`), its record, its
 * `/kehikot-here` (`here`), its listing and what its page decides to open — with the stand-in `claude`
 * (`test/stand-in/claude`) on PATH and a temporary project. A conversation's record in Claude Code's own folder is
 * written where the program writes it (`<config>/projects/<folder>/<id>.jsonl`), as it does once a conversation is
 * spoken to. Conversations are named by title in the sentences; this keeps which id each title is.
 *
 * What starts a run is what `startTask` writes once Root's start reached the host door (`born` with the task), and a
 * turn's end is what the module's hooks write (`markSession`: the state and the working mark).
 */

export class ClaudeWorld extends AttachmentWorld<Listing, Places> implements PlacesWorld {
  readonly program = 'Claude Code'
  private readonly runs: Runs

  constructor() {
    super({
      folders: { prefix: 'kehikko-claude-behaviour-', join, tmpdir, mkdtempSync, realpathSync, rmSync }, ticket: TICKET, answer, decide, placeKey, born, markSession }, {
      readPlaces, change, homeOf, placeEntryFor, assign,
      withMissingTranscript: settled => new Runs({
        program: { ...this.program_, settled }, spawn: () => { throw new Error('unexpected spawn') },
        screen: headless, every: null, watchEvery: null,
      }),
    })
    this.installStandIn(join(import.meta.dir, '..', 'test', 'stand-in'), process.env, delimiter, {
      names: ['claude'], executable: ['claude'], copyFileSync, chmodSync,
    })
    const program: Program = { ...PROGRAM, active: async () => ({ known: true, active: this.running }) }
    this.runs = new Runs({ program, spawn: () => { throw new Error('nothing is started here') }, screen: headless, every: null, watchEvery: null })
    this.program_ = program
  }

  private readonly running: Active[] = []
  private readonly program_: Program

  /** A new conversation's id, with its record where Claude Code keeps one: it has been spoken to. */
  conversation(title: string): string {
    this.n += 1
    /* A fresh id each time: the module's runs live as long as the test process, so an id an earlier scenario used
       would still name that scenario's run (and its title) here. */
    const id = randomUUID()
    this.ids.set(title, id)
    const folder = recordDirs(this.project)[0]!
    mkdirSync(folder, { recursive: true })
    /* Its record folder is Claude Code's, under the test's home: removed with the scenario. */
    this.made.push(folder)
    const at = new Date(Date.now() - (100 - this.n) * 60_000).toISOString()
    writeFileSync(
      join(folder, `${id}.jsonl`),
      `${JSON.stringify({ type: 'user', sessionId: id, cwd: this.project, timestamp: at, message: { role: 'user', content: title } })}\n${JSON.stringify({ type: 'ai-title', aiTitle: title, sessionId: id })}\n`,
    )
    return id
  }

  async connectsHere(space: string, title: string): Promise<void> {
    await this.connectExternal(space, title, this.running, this.runs,
      (id, needs) => here(id, '', { ...needs, program: this.program_ }))
  }

  async failedStart(space: string): Promise<void> {
    const project = this.dir('fresh')
    const folder = join(project, '.kehikot', 'claude')
    mkdirSync(folder, { recursive: true })
    const program: Program = {
      ...this.program_,
      settled: async () => null,
      supports: async (file) => ({ ...await this.program_.supports(file), backgrounds: false, tells: false, plugins: false, configures: false }),
    }
    await this.checkFailedStart(space, {
      project, folder, join, readFileSync, chmodSync,
      make: spawn => new Runs({ program, spawn, screen: headless, every: null, watchEvery: null }),
    })
  }

  async switchTerminal(space: string, mode: string): Promise<void> {
    const place = this.place(space)
    const previous = this.listedNow(space)[0]!
    const next = this.conversation('Unrelated')
    const foreign = mode === 'another space'
    if (foreign) this.must(born(this.project, this.place('Elsewhere'), next, 'b'.repeat(43)))
    const claims: string[] = []
    const writes: string[] = []
    let closed = false
    const waiting = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    let delay = false
    const runs = new Runs({
      program: this.program_, screen: headless, every: null, watchEvery: null, meterEvery: null,
      port: () => 9, doors: async () => [], place: async () => {
        if (delay) {
          waiting.resolve()
          await release.promise
        }
        return null
      },
      spawn: () => ({ pid: 0, write(text) { writes.push(text) }, resize() {}, kill() {}, onData() {}, onExit() {} }),
    })
    const open = () => runs.open({ what: 'session', projectPath: this.project, place, session: previous, cols: 80, rows: 24 },
      { say(data) { if (typeof data.session === 'string') claims.push(data.session) }, output() {}, close() { closed = true } })
    const run = await open()
    if ('code' in run) throw new Error(run.why)
    const token = run.token!
    if (!runs.deliverySessions().some(row => row.own && row.key === previous && row.token === token)) throw new Error('Missing original delivery')
    if (mode === 'replacement') {
      this.must(assign(this.project, place, next, { own: true, replace: [previous] }))
    } else {
      const input = { tool_name: 'Bash', tool_input: { command: 'bun test' } }
      runs['keepGuards'](token, [{ module: 'kehikot.queue', name: 'Queue', guard: {
        id: 'queue', tool: 'shell', match: { commands: ['bun test'] }, action: 'rewrite',
        rewrite: 'KEHIKOT_PLACE=original queue {command}', why: 'Queue tests',
      } }])
      if (!JSON.stringify(await runs.guard(previous, token, input, false)).includes('KEHIKOT_PLACE=original')) throw new Error('Missing cached rewrite before switch')
      delay = true
      const late = runs.context('SessionStart', previous, token)
      await waiting.promise
      await runs.context('SessionStart', next, token)
      release.resolve()
      if (await late) throw new Error('Late context reached the switched chat')
      const blocked = await runs.guard(next, token, input, false)
      if (!blocked || typeof blocked !== 'object' || !('hookSpecificOutput' in blocked) ||
          !('permissionDecision' in blocked.hookSpecificOutput) || blocked.hookSpecificOutput.permissionDecision !== 'deny') throw new Error('Switched chat inherited a guard')
      if (!closed || runs.find(previous) || runs.find(next) || claims.includes(next)) throw new Error('Viewer followed a different conversation')
      if (!('code' in await open())) throw new Error('Reopening the original exposed a switched terminal')
    }
    const before = writes.length
    if (runs.deliverySessions().some(row => row.token === token && row.own) ||
        await runs.deliver(previous, 'old') !== 'rejected' || await runs.deliver(next, 'new') !== 'rejected' || writes.length !== before ||
        (await runs.recordedPlace(token, this.project)).place) throw new Error('Old token still routes to a conversation')
    const read = readPlaces(this.project)
    if (!read.ok) throw new Error(read.error)
    if (read.value.sessions[next]?.token !== (foreign ? 'b'.repeat(43) : undefined)) throw new Error('Token crossed conversations')
  }

  async continueDuringWrite(space: string): Promise<void> {
    const key = this.key(space)
    const previous = this.listedNow(space)[0]!
    const next = this.conversation('Continued')
    const other = this.conversation('Another owner')
    const token = 'q'.repeat(43)
    this.must(born(this.project, this.place('Elsewhere'), other, null))
    const file = join(this.project, '.kehikot', 'claude', 'places.json')
    this.must(markSession(this.project, previous, entry => {
      entry.token = token
      entry.decision = { at: 123, text: 'Proceed?', choices: ['Yes', 'No'] }
      return true
    }))
    // Start the queued metadata write and yield to its first filesystem await.
    const pending = flushRecord()
    await Promise.resolve()
    try {
      if (follow(this.project, previous, other).ok) throw new Error('Continuation took another space’s owner')
      this.must(follow(this.project, previous, next))
      const disk = JSON.parse(readFileSync(file, 'utf8'))
      if (disk.places[key].own !== next || disk.sessions[previous].home || disk.sessions[next].decision?.text !== 'Proceed?') {
        throw new Error('Continuation returned before ownership and the question moved on disk')
      }
    } finally {
      await pending
    }
    const disk = JSON.parse(readFileSync(file, 'utf8'))
    if (homeOf(disk, previous) || placeEntryFor(disk, previous) || byToken(disk, token)?.id !== next ||
        homeOf(disk, next) !== key || homeOf(disk, other) !== this.key('Elsewhere') ||
        disk.places[this.key('Elsewhere')].own !== other || disk.sessions[previous].decision ||
        disk.places[key].own !== next || disk.sessions[next].decision?.text !== 'Proceed?') {
      throw new Error('An older metadata write replaced the new owner or question')
    }
  }

  async leftAsLastOpen(space: string, title: string): Promise<void> {
    /* The file as a release before this one wrote it: the conversation the place last had open, named as such. */
    const file = join(this.project, '.kehikot', 'claude', 'places.json')
    /* What the module holds is on disk first: the record is written in the background. */
    await flushRecord()
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { places: Record<string, { current?: string }> }
    raw.places[this.key(space)]!.current = this.id(title)
    writeFileSync(file, JSON.stringify(raw, null, 2))
  }

  async works(title: string): Promise<void> {
    const active = spyOn(theRuns(), 'activeState').mockImplementation(id => id === this.id(title) ? 'working' : null)
    this.undo.push(() => active.mockRestore())
    await super.works(title)
  }

  async othersItems(): Promise<{ label: string; detail: string }[]> {
    const read = readPlaces(this.project)
    if (!read.ok) throw new Error(read.error)
    /* The titles the program says, as the module's runs learn them. */
    const known = await this.program_.sessions(this.project, [...this.ids.values()])
    const titles = new Map(known.map((one) => [one.id, one.label]))
    return recordRows(read.value, this.project, Date.now(), titles)
      .filter((row) => row.id.startsWith('others-here:'))
      .map((row) => ({ label: row.label, detail: row.detail }))
  }

  async programHas(title: string): Promise<boolean> {
    return (await recordFile(this.project, this.id(title))) !== null
  }

  async end(): Promise<void> {
    // Listing a place starts recovery on the door's Runs. Its transcript scan
    // can enqueue record edits after the listing itself has returned.
    await Promise.all([theRuns().recovered(this.project), this.runs.recovered(this.project)])
    await flushRecord()
    for (const one of this.undo.reverse()) one()
    this.removeFolders(existsSync)
  }
}
