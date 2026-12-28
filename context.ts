import { spaceOf } from 'kehikot-agent-kit/page/place'
import { subSpacesNote } from 'kehikot-agent-kit/serve/sub-spaces'
import { checkPosting, type Posting, type PostingAsked } from 'kehikot-agent-kit/serve/posting'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { checkToolCall, checkoutOf } from 'kehikot-module-protocol/serve'
import { CLI_TOOLS, doorCarriesPlace, guardSays, toolReading, sessionNotes, subagentNotes, type NotesPlace, type PlacedGuard, type WorkQueue } from 'kehikot-module-protocol'
import { placeKey } from './place.ts'
import { postingPort } from './posting.ts'
import { BOOT, restartedSince } from './restarted.ts'
import { restartNote, unguardedSaid } from './workQueue.ts'
import { PLACE_TOKEN, born, byToken, homeOf, isPlaceless, placeAt, projectRoot, readPlaces, readSettings, type NamedPlace, type Places } from './record.ts'
import { type ContextNeeds, FILE_TRIES, FILE_EVERY, type HookAnswer, EVENTS, readTold, SELF, type Said, SAID_CHANGES, writeTold, type Started } from './contextHistory.ts'
export { type Started, type ContextNeeds, type ContextEvent, type HookAnswer, type Told, type Said, SELF, RESEARCH_LINE, readTold, boardToldOf, toldWords } from './contextHistory.ts'

/** A place filed under a key, with the names the record and the place it was started at know it by. */
function named(key: string, places: Places, started: NamedPlace): NamedPlace | null {
  const read = placeAt(places, key)
  /* The kehikko it was started on, when the record has none beside the space's key yet. */
  const place = read && read.kehikko === null && placeKey(started) === key ? { ...read, kehikko: started.kehikko } : read
  if (!place) return null
  const entry = Object.hasOwn(places.places, key) ? places.places[key] : undefined
  const same = placeKey(started) === key
  return {
    ...place,
    ...(entry?.kehikko?.name || (same && started.kehikkoName) ? { kehikkoName: entry?.kehikko?.name || started.kehikkoName } : {}),
    ...(same && started.partNames ? { partNames: started.partNames } : {}),
  }
}

/**
 * File a conversation this module started under the place it was started at, when the record
 * files it nowhere and nobody said otherwise (see "The filing"). True when it was filed now.
 */
export async function autoFile(projectPath: string, place: NamedPlace, session: string, token: string, needs: ContextNeeds, placeless = false): Promise<boolean> {
  const read = readPlaces(projectPath)
  if (!read.ok) return false
  const entry = Object.hasOwn(read.value.sessions, session) ? read.value.sessions[session] : undefined
  if (homeOf(read.value, session) || entry?.ignored || entry?.detached || isPlaceless(read.value, session)) return false
  if (!(await needs.program.settled(projectPath, session, 0)) || needs.current?.() === false) return false
  /* One token, one conversation: a conversation cleared into a new one in the same process is filed without it. */
  const free = !byToken(read.value, token)
  const before = ownOfKey(read.value, placeKey(place))
  const written = born(projectPath, place, session, free ? token : null, placeless ? { placeless: true } : {})
  if (!written.ok) {
    needs.log(`claude: ${session} could not be filed under the place it was started at — ${written.error}`)
    return false
  }
  needs.log(`claude: ${session} filed under the place it was started at${before ? '' : ', as its kehikko’s own (it had none)'} — no /kehikot-here needed`)
  needs.told(projectPath, { key: placeKey(place), session })
  return true
}

/** A place as the notes say it: the folder, the space (or, from an older host, the epic and parts by id and name), the kehikko by key and name. */
function notesPlace(projectPath: string, place: NamedPlace): NotesPlace {
  const kehikko = place.kehikko ? ('key' in place.kehikko ? place.kehikko.key : String(place.kehikko.id)) : null
  return {
    project: projectPath,
    epic: place.epic,
    parts: place.parts.map((id, i) => ({ id, ...(place.partNames?.[i] ? { name: place.partNames[i] } : {}) })),
    kehikko: kehikko ? { key: kehikko, ...(place.kehikkoName ? { name: place.kehikkoName } : {}) } : null,
    ...(place.space?.length ? { space: place.space.map((step) => ({ ...step })) } : {}),
  }
}

const ownOfKey = (places: Places, key: string): string | null => (Object.hasOwn(places.places, key) ? (places.places[key]?.own ?? places.places[key]?.current ?? null) : null)

/** File it now, or a moment later while Claude Code writes its record of the prompt just sent. */
async function fileSoon(projectPath: string, place: NamedPlace, session: string, token: string, needs: ContextNeeds, left = FILE_TRIES, placeless = false): Promise<void> {
  if (await autoFile(projectPath, place, session, token, needs, placeless) || needs.current?.() === false) return
  const read = readPlaces(projectPath)
  const entry = read.ok && Object.hasOwn(read.value.sessions, session) ? read.value.sessions[session] : undefined
  if (left <= 1 || !needs.later || (read.ok && homeOf(read.value, session)) || entry?.ignored || entry?.detached) return
  needs.later(() => void fileSoon(projectPath, place, session, token, needs, left - 1, placeless).catch(() => {}), FILE_EVERY)
}

/**
 * Answer one hook: file the conversation where it was started if it belongs nowhere yet, and say
 * what it is to be told — everything at a start, what changed at a prompt, or nothing (null).
 */
export async function context(asked: { event: string; session: string; token: string | null }, needs: ContextNeeds): Promise<HookAnswer | null> {
  const event = EVENTS.find((one) => one === asked.event)
  const { session, token } = asked
  if (!event || !needs.program.isId(session) || !token || !PLACE_TOKEN.test(token)) return null
  if (event === 'SubagentStart') return subagentContext(session, token, needs)
  const started = needs.startedOf(token)
  if (!started) return null
  const root = projectRoot(started.projectPath)
  if (!root.ok) return null
  const projectPath = root.value

  /* A session that outlived a restart of this module (and so of its door, and likely Kehikot's) is told once, at the first event after
     it that is not a start, that its tools may be gone, how the person brings them back and how to hand heavy work to the work queue
     from the shell, when one is provided (restarted.ts, workQueue.ts). Marked at a start too: a session started or woken now has its
     tools. Before anything returns early: a session working on its own between prompts hears it between its tool calls, which before
     marked it and said nothing, so it was never told (Jalez/kehikko#766). */
  const restarted = restartedSince(join(dirname(needs.toldFile(token)), 'boot'), needs.boot ?? BOOT)
  const note = event !== 'SessionStart' && restarted ? restartNote((await needs.workQueue?.().catch(() => null)) ?? null, RECONNECT) : null
  const noteOnly = note ? { hookSpecificOutput: { hookEventName: event, additionalContext: note } } : null

  /* Between tool calls (#558): nothing to file, and the host is asked only when there may be news. */
  if (event === 'PostToolUse' && needs.between && !needs.between.due(token, projectPath)) return noteOnly
  /* A prompt was sent: the conversation exists, or is about to. A start of one the record holds already (resumed, woken) is filed at once. */
  if (event === 'UserPromptSubmit') await fileSoon(projectPath, started.place, session, token, needs, FILE_TRIES, started.placeless === true)
  else if (event !== 'PostToolUse') await autoFile(projectPath, started.place, session, token, needs, started.placeless === true)

  if (needs.current?.() === false) return null
  const { place, key, kehikko, answer, hostDoor } = await contextAt(projectPath, session, started, token, needs)
  if (needs.current?.() === false) return null

  /* The words are the protocol's, the same for every agent module; this module only delivers them. */
  const file = needs.toldFile(token)
  const told = readTold(file)
  const notes = sessionNotes(
    {
      place: place ? notesPlace(projectPath, place) : null,
      /* A kehikko this record names only by its old row number was not asked about: its modules are read_canvas's to say. */
      modules: place?.kehikko && !kehikko ? null : (answer?.modules ?? null),
      absent: answer?.absent ?? null,
      hostDoor,
      self: SELF,
      connected: needs.doorsOf(token),
      /* The skills it has: the host lists what can load on the kehikko now, which a conversation started before a change lacks. */
      holds: needs.holdsOf?.(token) ?? null,
      key,
      /* Unread messages from other agent sessions, handed by the host and now delivered (protocol 2.41.0). */
      messages: answer?.messages ?? null,
      messagesMore: answer?.messagesMore ?? 0,
      /* Only a door that carries the token lists the message tools; one without is told so, and how to get them (protocol 2.66.0, issue #80). */
      messaging: answer?.messages ? { session, listed: doorCarriesPlace(needs.handedDoors?.(token) ?? needs.doorsOf(token), SELF) } : null,
      /* The person's standing permission to act on messages (protocol 2.43.0), this project's setting. */
      actOnMessages: readSettings(projectPath).actOnMessages,
      /* The skills the person wrote for this kehikko (protocol 2.53.0): loaded at the start; one added since is said with where to read it. */
      kehikkoSkills: place?.kehikko && !kehikko ? null : (answer?.kehikkoSkills ?? null),
      /* Kehikot's own changes for agents (protocol 2.62.0); each module's are on it in `modules`. Said once after an update. */
      host: answer?.host ?? null,
      /* The project's notice board (protocol 2.114.0): what other sessions and the person say is true there now, quoted, to read. Whole at a start, then each change once. */
      board: answer?.notices ?? null,
    },
    event === 'SessionStart' ? 'start' : 'prompt',
    told,
  )
  let text = notes.text
  if (text === null) return noteOnly
  /* Sub-space-driven work (Jalez/kehikko#579): a start names the space's sub-spaces by path and where work that belongs to one goes, the same line in every agent module (`kehikot-agent-kit/serve/sub-spaces`). */
  if (notes.kind === 'start' && place) {
    const subSpaces = subSpacesNote((await needs.spacesTree?.(projectPath).catch(() => null)) ?? null, spaceOf(place), hostDoor)
    if (subSpaces) text = `${text}\n${subSpaces}`
  }
  if (needs.current?.() === false) return null
  const at = Date.now()
  const said: Said = notes.kind === 'start' || !told?.said ? { start: { at, text }, changes: [] } : { start: told.said.start, changes: [...told.said.changes, { at, text }].slice(-SAID_CHANGES) }
  writeTold(file, { ...notes.told, said })
  return { hookSpecificOutput: { hookEventName: event, additionalContext: note ? `${text}\n\n${note}` : text } }
}

function currentPlace(projectPath: string, session: string, started: Started) {
  /* Where it belongs now: the record's say, else where it was started (it is filed there at its first prompt). */
  const read = readPlaces(projectPath)
  const places = read.ok ? read.value : null
  const home = places ? homeOf(places, session) : null
  const entry = places && Object.hasOwn(places.sessions, session) ? places.sessions[session] : undefined
  return home && places ? named(home, places, started.place) : entry?.detached || entry?.ignored ? null : started.place
}

async function contextAt(projectPath: string, session: string, started: Started, token: string, needs: ContextNeeds) {
  const place = currentPlace(projectPath, session, started)
  const key = place ? placeKey(place) : null

  const kehikko = place?.kehikko && 'key' in place.kehikko ? place.kehikko.key : null
  const answer = place ? await needs.host({ projectPath, projectId: started.projectId, token, kehikko, messages: true, notices: true }).catch(() => null) : null
  const hostDoor = answer?.doors.find((door) => door.module === 'kehikko')?.name ?? null
  /* The guards of the modules placed there (protocol 2.61.0), for the Bash hook: asked anyway, kept fresh at every prompt. */
  if (answer && needs.current?.() !== false) needs.keepGuards?.(token, answer.guards ?? [])
  /* What the host had for it is handed now; between tool calls it waits for a knock or the minute again. */
  if (answer) needs.between?.told(token)
  return { place, key, kehikko, answer, hostDoor }
}

/**
 * How the person brings back the MCP servers Claude Code gave up on (2.1.284 and later): said in the note after a restart.
 * Claude Code does not reconnect them by itself, and nothing Kehikot sends can reach a server it gave up on (a
 * `tools/list_changed` goes over the connection that is gone), so the person is asked.
 */
export const RECONNECT = 'Claude Code does not reconnect them by itself: if they fail (ECONNREFUSED) or are missing, tell the person, who brings them back by typing /mcp reconnect all.'

/* ------------------------------------------------------------------------ *
 * Subagents and guards (protocol 2.61.0)
 * ------------------------------------------------------------------------ */

/** Where the conversation behind a token belongs now, as `context` reads it, without filing anything. Null when it belongs nowhere. */
function whereNow(session: string, token: string, needs: Pick<ContextNeeds, 'startedOf'>): { projectPath: string; started: Started; place: NamedPlace; kehikko: string | null } | null {
  const started = needs.startedOf(token)
  if (!started) return null
  const root = projectRoot(started.projectPath)
  if (!root.ok) return null
  const projectPath = root.value
  const place = currentPlace(projectPath, session, started)
  if (!place) return null
  const kehikko = place.kehikko && 'key' in place.kehikko ? place.kehikko.key : null
  return { projectPath, started, place, kehikko }
}

/**
 * What a subagent the session starts is told (Claude Code's `SubagentStart`, through `context.sh`):
 * the protocol's `subagentNotes` — the place, what each module on the kehikko says to agents, the
 * guards there and the kehikko's skills. A subagent starts with only its brief, so without this a
 * module's line never reaches it. Asked of the host WITHOUT messages: those are the session's, and a
 * subagent's notes never count them delivered. Nothing is kept of what was said.
 */
async function subagentContext(session: string, token: string, needs: ContextNeeds): Promise<HookAnswer | null> {
  const where = whereNow(session, token, needs)
  if (!where) return null
  const { projectPath, started, place, kehikko } = where
  const answer = await needs.host({ projectPath, projectId: started.projectId, token, kehikko, messages: false, notices: true }).catch(() => null)
  if (answer && needs.current?.() !== false) needs.keepGuards?.(token, answer.guards ?? [])
  const unread = place.kehikko && !kehikko
  const text = subagentNotes(
    {
      place: notesPlace(projectPath, place),
      modules: unread ? null : (answer?.modules ?? null),
      absent: answer?.absent ?? null,
      hostDoor: answer?.doors.find((door) => door.module === 'kehikko')?.name ?? null,
      self: SELF,
      holds: needs.holdsOf?.(token) ?? null,
      kehikkoSkills: unread ? null : (answer?.kehikkoSkills ?? null),
      /* Kehikot's own changes for agents (protocol 2.62.0), told to a subagent as to its session. */
      host: answer?.host ?? null,
      /* The project's notice board (protocol 2.114.0): a subagent edits files too. Nothing is kept as told. */
      board: answer?.notices ?? null,
    },
    answer?.guards ?? null,
    /* What the session was last told: what changed since then is said to the subagent too (protocol 2.62.0). Nothing is written. */
    readTold(needs.toldFile(token)),
  )
  return text ? { hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: text } } : null
}

/** How long the guards kept for a session are used before the host is asked again. */
export const GUARDS_FRESH_MS = 30_000

/** What a PreToolUse hook prints: the command to run instead, or the refusal. */
export type GuardAnswer =
  | { hookSpecificOutput: { hookEventName: 'PreToolUse'; updatedInput: Record<string, unknown>; additionalContext: string } }
  | { hookSpecificOutput: { hookEventName: 'PreToolUse'; permissionDecision: 'deny'; permissionDecisionReason: string } }

/** A command that may post was checked and runs as written. `guard.sh` lets such a command run on nothing less: not on an empty answer, not on none. */
export const CLEAR = { clear: true } as const

/**
 * THE ANSWER to one tool call, from Claude Code's PreToolUse input and the session's guards: pure but
 * for what `files` reads. Every call goes through the protocol's one check (`checkToolCall`, protocol
 * 2.80.0), which applies every guard kind the placed modules declare to whichever of Claude Code's tools
 * it holds (`CLI_TOOLS.claude`): a shell guard to Bash, an edit guard to each file Edit, Write,
 * MultiEdit or NotebookEdit edits (a relative path read against the hook's `cwd`).
 *
 * A rewrite gives the WHOLE input back with only the command changed (Claude Code replaces the input
 * with `updatedInput`), and no `permissionDecision`, so the person's permission rules judge the command
 * that will run, as they would any other. A deny refuses with the module's words (`guardSays`). Null:
 * run it as written — a tool no guard holds, no guard, or `direct` (KEHIKOT_DIRECT in the session's
 * environment).
 */
export function guardAnswer(input: unknown, guards: readonly PlacedGuard[], direct = false, files: EditFiles = EDIT_FILES): GuardAnswer | null {
  const said = input && typeof input === 'object' ? (input as { tool_name?: unknown; tool_input?: unknown; cwd?: unknown }) : null
  if (!said || !said.tool_input || typeof said.tool_input !== 'object' || Array.isArray(said.tool_input)) return null
  const toolInput = said.tool_input as Record<string, unknown>
  const cwd = typeof said.cwd === 'string' ? said.cwd : null
  const decision = checkToolCall({ cli: CLI, tool: said.tool_name, input: toolInput, cwd }, guards, { home: files.home, checkoutOf: files.checkoutOf, env: direct ? { KEHIKOT_DIRECT: '1' } : {} })
  if (decision.action === 'pass') return null
  if (decision.action === 'deny') return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: guardSays(decision) } }
  /* The wrapper may wait in line for many minutes, and a Bash call that times out cancels the queued run: so it runs in the
     background (Claude Code tells the session when it exits) — unless the agent already chose, either way. */
  const chose = 'run_in_background' in toolInput && toolInput.run_in_background !== undefined
  const updatedInput = { ...toolInput, [decision.field]: decision.command, ...(chose ? {} : { run_in_background: true }) }
  const note = chose ? '' : ` ${QUEUED_IN_BACKGROUND}`
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput, additionalContext: guardSays(decision) + note } }
}

/** This CLI's name in the protocol's table of agent CLIs' tools. */
export const CLI = 'claude'

/**
 * The tools the guard hook is matched on: every Claude Code tool the protocol's table says a guard
 * kind holds (`CLI_TOOLS.claude`; Bash and the edit tools at 2.80.0). A tool the table gains later is
 * hooked on the next protocol pin, with nothing written here.
 */
export const GUARD_MATCHER = Object.keys(CLI_TOOLS[CLI]).join('|')

/** What the answer reads of this computer: the home folder for `~/` patterns, and which kind of git checkout a file is in (`checkoutOf`). */
export interface EditFiles {
  home: string | null
  checkoutOf(path: string): 'main' | 'linked' | null
}

export const EDIT_FILES: EditFiles = {
  home: homedir(), // kehikot-storage: allow read-only: the home folder an edit guard's ~/ patterns name
  checkoutOf: (path) => checkoutOf(path),
}

/**
 * What `guard.sh` prints when Kehikot did not answer and the command runs unguarded: one line, kept
 * beside the session's token (`kehikot/unguarded`) and rewritten when the work queue the host names
 * changes, so its words are that queue's own. Without the file the script says only that the guards
 * were not asked.
 */
export function unguardedHook(queue: WorkQueue | null): string {
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: unguardedSaid(queue) } })
}

/** What an agent is told when its command was queued and set to run in the background. */
export const QUEUED_IN_BACKGROUND = "Queued in the background; you'll be told when it finishes."


export interface GuardNeeds extends Pick<ContextNeeds, 'program' | 'startedOf' | 'host'> {
  /** The guards kept for a token's session, and when; null when none are kept. */
  keptGuards(token: string): { at: number; guards: PlacedGuard[] } | null
  keepGuards(token: string, guards: PlacedGuard[]): void
  now?(): number
  /** Whether a command posts a text that names another project of the person's (the kit's `checkPosting`). */
  posting?(command: string, cwd: string | null, vars: PostingAsked['vars']): Promise<Posting>
}

/**
 * The session's Bash hook (`guard.sh` → `POST /api/guard`): what becomes of one command, its own or a
 * subagent's, under the guards of the modules placed on its kehikko. The guards kept from the last
 * ask of the host are used while fresh (`GUARDS_FRESH_MS`), else the host is asked again, without
 * messages. Any doubt — no place, no host, a token this module did not give out — is null: the
 * command runs as written.
 *
 * First, and whatever the guards and `direct` say: a command that posts (`gh`, `git push`) is held to the kit's
 * `checkPosting`. Refused when its text names another project of the person's or cannot be read; unknown while the
 * host does not answer.
 */
export async function guard(asked: { session: string; token: string | null; input: unknown; direct?: boolean; posting?: PostingAsked }, needs: GuardNeeds): Promise<GuardAnswer | typeof CLEAR | null | typeof UNKNOWN> {
  const { session, token } = asked
  if (!needs.program.isId(session) || !token || !PLACE_TOKEN.test(token)) return null
  const said = asked.input && typeof asked.input === 'object' ? (asked.input as { tool_name?: unknown; tool_input?: Record<string, unknown> | null; cwd?: unknown }) : null
  const reading = toolReading(CLI, said?.tool_name)
  if (!reading) return null
  const command = reading.kind === 'shell' ? said?.tool_input?.[reading.command] : undefined
  if (typeof command === 'string') {
    const cwd = typeof said?.cwd === 'string' ? said.cwd : null
    const posting = await (needs.posting ?? ((text, folder, vars) => checkPosting(text, folder, postingPort(vars))))(command, cwd, asked.posting?.vars)
    if (posting.action === 'refuse') return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: posting.why } }
    if (posting.action === 'unknown') return UNKNOWN
  }
  const now = needs.now?.() ?? Date.now()
  const kept = needs.keptGuards(token)
  let guards = kept && now - kept.at < GUARDS_FRESH_MS ? kept.guards : null
  if (guards === null) {
    const where = whereNow(session, token, needs)
    const answer = where ? await needs.host({ projectPath: where.projectPath, projectId: where.started.projectId, token, kehikko: where.kehikko, messages: false }).catch(() => null) : null
    /* The session has a place, the host did not answer (Kehikot restarting) and nothing was kept: not known, so not "no guards". guard.sh asks again. */
    if (where && !answer && !kept) return UNKNOWN
    guards = answer ? (answer.guards ?? []) : (kept?.guards ?? [])
    needs.keepGuards(token, guards)
  }
  return guardAnswer(asked.input, guards, Boolean(asked.direct)) ?? (asked.posting?.sure && typeof command === 'string' ? CLEAR : null)
}

/** What `guard` answers when the session's guards cannot be known now: `/api/guard` says 503, and the hook asks again while Kehikot restarts. */
export const UNKNOWN = 'unknown' as const
