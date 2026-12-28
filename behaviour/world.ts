import { change } from '../recordStorage.ts'
import { spyOn } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

import type { PlacesWorld } from 'kehikot-agent-kit/behaviour/places-steps'

import { answer, type Listing } from '../doors.ts'
import { here, type HereNeeds } from '../here.ts'
import { placeEntryFor, Runs, theRuns, TICKET, headless, recordRows } from '../live.ts'
import { placeKey } from '../place.ts'
import { PROGRAM, recordDirs, recordFile, type Active, type Program } from '../program.ts'
import { assign, byToken, follow, homeOf, born, flushRecord, markSession, readPlaces } from '../record.ts'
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

const KEHIKKO = { key: 'k1a2b3c4' }

export class ClaudeWorld implements PlacesWorld {
  readonly program = 'Claude Code'
  answer: { outcome: string; words: string } | null = null
  opened?: string
  private readonly made: string[] = []
  private readonly ids = new Map<string, string>()
  private readonly undo: (() => void)[] = []
  private n = 0
  readonly project: string
  private readonly runs: Runs

  constructor() {
    this.project = this.dir('project')
    /* The stand-in `claude` on PATH, in a folder of its own, so the module finds a program. */
    const bin = this.dir('bin')
    copyFileSync(join(import.meta.dir, '..', 'test', 'stand-in', 'claude'), join(bin, 'claude'))
    chmodSync(join(bin, 'claude'), 0o755)
    const path = process.env.PATH
    process.env.PATH = `${bin}${delimiter}${path ?? ''}`
    this.undo.push(() => {
      process.env.PATH = path
    })
    const program: Program = { ...PROGRAM, active: async () => ({ known: true, active: this.running }) }
    this.runs = new Runs({ program, spawn: () => { throw new Error('nothing is started here') }, screen: headless, every: null, watchEvery: null })
    this.program_ = program
  }

  private readonly running: Active[] = []
  private readonly program_: Program

  private dir(what: string): string {
    const one = realpathSync(mkdtempSync(join(tmpdir(), `kehikko-claude-behaviour-${what}-`)))
    this.made.push(one)
    return one
  }

  private place(space: string) {
    const id = space.toLowerCase()
    return { epic: id, parts: [] as string[], kehikko: KEHIKKO, kehikkoName: 'Development' }
  }

  private key(space: string): string {
    return placeKey(this.place(space))
  }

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

  private id(title: string): string {
    const id = this.ids.get(title)
    if (!id) throw new Error(`no conversation is called ${JSON.stringify(title)} here`)
    return id
  }

  private title(id: string | null): string {
    if (id === null) return 'a new conversation'
    for (const [title, one] of this.ids) if (one === id) return title
    return id
  }

  private must<T>(written: { ok: true; value?: T } | { ok: false; error: string }): void {
    if (!written.ok) throw new Error(written.error)
  }

  async personStarts(space: string, title: string): Promise<void> {
    this.must(born(this.project, this.place(space), this.conversation(title), null, { label: title }))
  }

  async rootStartsRun(space: string, title: string): Promise<void> {
    const id = this.conversation(title)
    if (born(this.project, this.place(space), id, null, { label: title, title, task: true }).ok) throw new Error('Second attachment accepted')
    this.legacy(space, title, true)
  }

  async connectsHere(space: string, title: string): Promise<void> {
    const id = this.conversation(title)
    this.running.push({ session: id, kind: 'interactive', called: 'interactive', handle: null, pid: 4000 + this.n, cwd: this.project, startedAt: 1, name: title })
    const page = `page-${this.n}-behaviour`
    this.runs.feeds(page)
    this.runs.show(page, { projectPath: this.project, key: this.key(space), place: this.place(space), onScreen: true })
    const needs: HereNeeds = {
      program: this.program_,
      showingIn: (path) => this.runs.showingIn(path),
      knownProjects: () => [this.project],
      hostHas: async (folder) => folder === this.project,
      told: (path, assigned) => this.runs.told(path, assigned),
    }
    const said = await here(id, '', needs)
    if (this.listedNow(space).includes(id) || !said.includes('attached conversation')) throw new Error(`Unexpected connection result: ${said}`)
    this.legacy(space, title, false)
    this.running.splice(this.running.findIndex((one) => one.session === id), 1)
  }

  // Simulate records left by releases which allowed two conversations.
  private legacy(space: string, title: string, task: boolean): void {
    this.must(change(this.project, (places) => {
      const key = this.key(space)
      const id = this.id(title)
      places.places[key]!.sessions.push(id)
      places.sessions[id] = { added: new Date().toISOString(), lastActive: null, label: title, home: key, ...(task ? { task: true as const } : {}) }
    }))
  }

  async failedStart(space: string): Promise<void> {
    const project = this.dir('fresh')
    const place = this.place(space)
    const folder = join(project, '.kehikot', 'claude')
    mkdirSync(folder, { recursive: true })
    const key = this.key(space)
    const file = join(folder, 'places.json')
    const program: Program = {
      ...this.program_,
      settled: async () => null,
      supports: async (file) => ({ ...await this.program_.supports(file), backgrounds: false, tells: false, plugins: false, configures: false }),
    }
    const calls: boolean[] = []
    const runs = new Runs({ program, spawn: () => {
      calls.push(Boolean(JSON.parse(readFileSync(file, 'utf8')).starting?.[key]?.handle))
      throw new Error('simulated spawn failure')
    }, screen: headless, every: null, watchEvery: null })
    const open = () => runs.open({ what: 'session', projectPath: project, place, session: null, cols: 120, rows: 40 }, { say() {}, output() {}, close() {} })
    chmodSync(folder, 0o500)
    try {
      const first = await open()
      if (!('code' in first) || calls.length || !first.why.includes('save')) throw new Error('A failed write must refuse the start before spawn')
    } finally {
      chmodSync(folder, 0o700)
    }
    await Promise.all([open(), open()])
    if (JSON.stringify(calls) !== '[true]') throw new Error(`Expected one reserved launch, got ${JSON.stringify(calls)}`)
    if (JSON.parse(readFileSync(file, 'utf8')).starting?.[key]) throw new Error('Failed spawn left a reservation')
    await open()
    if (JSON.stringify(calls) !== '[true,true]') throw new Error('Failed launch prevented a retry')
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

  async staleDetach(space: string): Promise<void> {
    const id = this.listedNow(space)[0]!
    this.must(assign(this.project, this.place('Elsewhere'), id, { own: true }))
    const result = await answer('POST', '/api/detach', new URLSearchParams(), { projectPath: this.project, key: this.key(space), session: id }, TICKET)
    if ((result!.body as { ok: boolean }).ok) throw new Error('Historical listing disconnected the current owner')
    const read = readPlaces(this.project)
    if (!read.ok || homeOf(read.value, id) !== this.key('Elsewhere') || !placeEntryFor(read.value, id)) throw new Error('Lost current attachment')
  }

  async scopedReplacement(space: string): Promise<void> {
    const historical = this.conversation('Legacy')
    const key = this.key(space)
    const other = this.key('Elsewhere')
    const old = this.listedNow(space)[0]!
    this.must(change(this.project, (places) => {
      places.sessions[historical] = { added: new Date().toISOString(), lastActive: null, label: 'Legacy' }
      places.places[key]!.sessions.push(historical)
      places.places[other] = { ...this.place('Elsewhere'), kehikko: null, sessions: [historical], current: historical }
    }))
    const before = await this.listing(space)
    if (before.attached?.length !== 1 || before.attached[0] !== old) throw new Error('Legacy history counted as attached')
    const id = this.conversation('New owner')
    const place = this.place(space)
    if (assign(this.project, place, id, { own: true, replace: [old, historical] }).ok) throw new Error('Cross-space replacement accepted')
    this.must(assign(this.project, place, id, { own: true, replace: [old] }))
    const read = readPlaces(this.project)
    if (!read.ok) throw new Error(read.error)
    const record = read.value
    if (record.sessions[historical]?.detached || !record.places[other]?.sessions.includes(historical) ||
        !record.places[key]?.sessions.includes(historical) || homeOf(record, historical) || placeEntryFor(record, historical) ||
        placeEntryFor(record, old) || !placeEntryFor(record, id)) throw new Error('Unsafe historical membership after replacement')
  }

  async reopenTogether(space: string): Promise<void> {
    const attempts: string[] = []
    const program: Program = {
      ...this.program_,
      settled: async (_project, id) => {
        attempts.push(id)
        return null // The saved transcript is unavailable on this machine.
      },
    }
    const runs = new Runs({ program, spawn: () => { throw new Error('unexpected spawn') }, screen: headless, every: null, watchEvery: null })
    const open = (key: string) => runs.open({
      what: 'session', projectPath: this.project, session: null, cols: 120, rows: 40,
      place: { ...this.place(space), kehikko: { key } },
    }, { say() {}, output() {}, close() {} })
    const expected = this.listedNow(space)[0]
    const results = await Promise.all([open('k1a2b3c4'), open('k9a8b7c6')])
    if (attempts.length !== 1 || attempts[0] !== expected || !results.every((result) => 'code' in result)) {
      throw new Error(`Expected one resume and no fallback, got ${JSON.stringify(attempts)} for ${expected}`)
    }
    await open('k9a8b7c6')
    if (attempts.at(1) !== expected) throw new Error('A failed start must allow a retry by the same id')
  }

  async choose(space: string, title: string): Promise<void> {
    const replace = (await this.listing(space)).attached
    if (replace?.length !== 2) throw new Error('Expected both full ids')
    const assign = async (session: string) => {
      const result = await answer('POST', '/api/assign', new URLSearchParams(), { projectPath: this.project, key: this.key(space), session, own: true, replace }, TICKET)
      return (result!.body as { ok: boolean }).ok
    }
    const id = this.id(title)
    const other = replace.find((one) => one !== id)!
    if (!await assign(id) || await assign(other)) throw new Error('The confirmed selection must only succeed once')
    const read = readPlaces(this.project)
    if (!read.ok || !read.value.sessions[other]?.detached || read.value.sessions[other]?.home) throw new Error('Old owner still attached')
  }

  private listedNow(space: string): string[] {
    const read = readPlaces(this.project)
    if (!read.ok) throw new Error(read.error)
    return read.value.places[this.key(space)]?.sessions ?? []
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

  async turnEnds(title: string, how: 'done' | 'needs-you'): Promise<void> {
    this.must(
      markSession(this.project, this.id(title), (entry) => {
        entry.stated = { state: how === 'done' ? 'finished' : 'needs-you', since: Date.now() }
        delete entry.working
        entry.turned = true
        return true
      }),
    )
  }

  async works(title: string): Promise<void> {
    const active = spyOn(theRuns(), 'activeState').mockImplementation(id => id === this.id(title) ? 'working' : null)
    this.undo.push(() => active.mockRestore())
    this.must(
      markSession(this.project, this.id(title), (entry) => {
        entry.stated = { state: 'working', since: Date.now() }
        entry.working = new Date().toISOString()
        return true
      }),
    )
  }

  async recordWritten(): Promise<void> {
    /* Any write: the module looks at a conversation and finds nothing new to say. */
    const [first] = this.ids.values()
    this.must(markSession(this.project, first!, () => false))
  }

  private async listing(space: string): Promise<Listing> {
    const query = new URLSearchParams({ projectPath: this.project, key: this.key(space) })
    const said = await answer('GET', '/api/place', query, null, TICKET)
    if (!said) throw new Error('the module does not answer /api/place')
    const body = said.body as Listing & { ok: boolean; error?: string }
    if (!body.ok) throw new Error(body.error ?? 'the listing failed')
    return body
  }

  async opens(space: string): Promise<string> {
    const listing = await this.listing(space)
    const step = decide(listing)
    if (listing.attached && listing.attached.length > 1 && step.do === 'open' && !step.session) return 'Choose a conversation'
    if (step.do !== 'open') throw new Error(`the place would ${step.do} the program, not open a conversation`)
    return this.title(step.session)
  }

  async listed(space: string): Promise<string[]> {
    const listing = await this.listing(space)
    const ids = listing.sessions.map((one) => one.id)
    const own = listing.own && ids.includes(listing.own) ? [listing.own] : []
    return [...own, ...ids.filter((id) => id !== listing.own)].map((id) => this.title(id))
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

  async deletes(space: string, title: string, confirm: boolean): Promise<{ outcome: string; words: string }> {
    const said = await answer('POST', '/api/delete-other', new URLSearchParams(), { projectPath: this.project, key: this.key(space), session: this.id(title), confirm }, TICKET)
    if (!said) throw new Error('the module does not answer /api/delete-other')
    const body = said.body as { outcome: string; lost?: string; said?: string; why?: string; error?: string }
    if (!body.outcome) throw new Error(body.error ?? 'Delete answered nothing')
    return { outcome: body.outcome, words: body.lost ?? body.said ?? body.why ?? '' }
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
    for (const one of this.made) if (existsSync(one)) rmSync(one, { recursive: true, force: true })
  }
}
