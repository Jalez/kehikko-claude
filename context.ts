import { spaceOf } from 'kehikot-agent-kit/page/place'
import { subSpacesNote } from 'kehikot-agent-kit/serve/sub-spaces'
import type { SpaceNode } from 'kehikot-module-protocol'
import { checkPosting, type Posting, type PostingAsked } from 'kehikot-agent-kit/serve/posting'
import type { BetweenTools } from 'kehikot-agent-kit/serve/between-tools'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import { keepLater, readKept } from './keptTexts.ts'

import { checkToolCall, checkoutOf } from 'kehikot-module-protocol/serve'
import { NOTICE_LIMITS, type BoardTold, CLI_TOOLS, doorCarriesPlace, guardSays, toolReading, researchLine, sessionNotes, subagentNotes, type NotesPlace, type NotesTold, type PlacedGuard, type WorkQueue } from 'kehikot-module-protocol'

import type { DoorsAsked, HostPlace } from './doorConfig.ts'
import { ID } from './manifest.ts'
import { placeKey } from './place.ts'
import { postingPort } from './posting.ts'
import type { Program } from './program.ts'
import { BOOT, restartedSince } from './restarted.ts'
import { restartNote, unguardedSaid } from './workQueue.ts'
import { PLACE_TOKEN, born, byToken, homeOf, isPlaceless, placeAt, projectRoot, readPlaces, readSettings, type NamedPlace, type Places } from './record.ts'

/**
 * What a session this module started is told of where it is, without anybody typing anything:
 * its place, and the modules on its kehikko. And the session filed under that place, as
 * `/kehikot-here` would file it.
 *
 * ## How it is told
 *
 * The plugin a session is given (`sessionPlugin` in skills.ts) holds two hooks — `SessionStart`
 * and `UserPromptSubmit` — that run `context.sh`, which posts the session's id and its place token
 * to `POST /api/context` and prints what comes back. Claude Code gives the model what such a hook
 * prints as `hookSpecificOutput.additionalContext` (measured on 2.1.309 with a scratch config and
 * a stand-in for the model: "SessionStart hook additional context: …" in the system prompt, and
 * "UserPromptSubmit hook additional context: …" beside the prompt). Sessions started outside
 * Kehikot do not have the plugin, so none of this reaches them: assigning one is a person's say.
 *
 *  - **At every start** — a new conversation, one resumed or woken, one cleared or compacted —
 *    the whole of it: the place, and one line per module on the kehikko, with its MCP server's
 *    name in this session and its skills.
 *  - **At a prompt**, only what changed since the session was last told: modules put on the
 *    kehikko or taken off it, or the conversation moved to another place by the person. Nothing
 *    when nothing changed. What it was told is kept beside its doors (`toldFile`), so a restart of
 *    this module does not tell it twice.
 *
 * The modules are the host's to say (`modules` and `absent` in its answer to `POST /host/place`,
 * asked again with the session's own token each time). A host too old to list them, or one that
 * does not answer, gets the place said and the modules left to `read_canvas`. The WORDS are the
 * protocol's (`sessionNotes`, 2.36.0), the same for every module that runs agent sessions: what a
 * module says to agents where it is, and what an installed one says where it is not, each quoted,
 * one line, and said to be text. What it was told is also kept in words, for the page's "What
 * this conversation was told" (`toldWords`).
 *
 * ## The filing
 *
 * A conversation this module started is filed under the place it was started at as soon as it is
 * a conversation — Claude Code holds a record of it — exactly as `/kehikot-here` files one: it
 * belongs there, and is that kehikko's own when the kehikko had none (`born`). `settle` in
 * live.ts does this while this process holds the run; the hook does it whatever happened to the
 * run in between (this module restarted, the view closed, the conversation cleared into a new
 * one). Never for a conversation the record already files somewhere — it stays where the person
 * put it — nor one a person took off its place (`detached`) or said is not a Kehikot one
 * (`ignored`).
 */

/** Where a token's conversation was started, as this module gave it out. */
export interface Started {
  projectPath: string
  projectId: string | null
  place: NamedPlace
  /** A task started with no place (Jalez/kehikko#827): filed as listed there, with no home and not as its own. */
  placeless?: true
}

export interface ContextNeeds {
  program: Pick<Program, 'isId' | 'settled'>
  /** Where the conversation behind a token was started: from the runs, what was issued, or its kept folder. Null for a token this module did not give out. */
  startedOf(token: string): Started | null
  /** The host's answer for this token now (`hostPlace`): its doors and the modules on its kehikko. */
  host(asked: DoorsAsked): Promise<HostPlace | null>
  /** The names of the doors the conversation was started with, when known. */
  doorsOf(token: string): string[] | null
  /**
   * The doors the conversation was started with, with their URLs, when known (protocol 2.66.0): its
   * notes say it can message only when its door of this module carries its token. Absent: the names.
   */
  handedDoors?(token: string): { name: string; url: string; module?: string }[] | null
  /** The skills the conversation has (`heldSkills` of its plugin), when known: its notes say apart those it lacks (protocol 2.44.0). */
  holdsOf?(token: string): string[] | null
  /** Where what the conversation was last told is kept. */
  toldFile(token: string): string
  /** The record changed under this project: what `/kehikot-here` calls after it files one. */
  told(projectPath: string, assigned?: { key: string; session: string }): void
  log(line: string): void
  /**
   * The project's tree of spaces (`spaces.tree`, `spaces:read`), for the line a start is told about sub-space-driven
   * work (`kehikot-agent-kit/serve/sub-spaces`): the space's sub-spaces by path. Absent or null: no line.
   */
  spacesTree?(projectPath: string): Promise<readonly SpaceNode[] | null>
  /** Run something a moment later: the filing is tried again while Claude Code writes its record. Absent: not again. */
  later?(run: () => void, ms: number): void
  /** Keep the guards the host handed for a token's session (protocol 2.61.0), for its Bash hook (`guard`). Absent: not kept. */
  keepGuards?(token: string, guards: PlacedGuard[]): void
  /** The guards last kept for a token's session, for its Bash hook when the host does not answer yet. */
  keptGuards?(token: string): { at: number; guards: PlacedGuard[] } | null
  /** The work queue the host names (`services.find`, protocol 2.81.0), for the note after a restart. Absent or null: none, and no queue is mentioned. */
  workQueue?(): Promise<WorkQueue | null>
  /** This process's start (`BOOT`), for the marker that says a session outlived a restart; a test passes its own. */
  boot?: string
  /** When a session asks again between its tool calls (`kehikot-agent-kit/serve/between-tools`). Absent: at every one. */
  between?: BetweenTools
}

/**
 * `PostToolUse` (Jalez/kehikko#558): between two tool calls of a turn the session is told what it would be told
 * at a prompt — a message or notice that came during the turn reaches it now, not at its next prompt. The host is
 * asked only when it knocked for the project since the session was last told, or once a minute (the agent kit's
 * `betweenTools`).
 */
export type ContextEvent = 'SessionStart' | 'UserPromptSubmit' | 'SubagentStart' | 'PostToolUse'
const EVENTS: readonly ContextEvent[] = ['SessionStart', 'UserPromptSubmit', 'SubagentStart', 'PostToolUse']

/** What a hook prints for Claude Code to add to the model's context. */
export interface HookAnswer {
  hookSpecificOutput: { hookEventName: ContextEvent; additionalContext: string }
}

/**
 * What a conversation was last told (the protocol's `NotesTold`: its place by key, the modules on it
 * and the installed ones absent from it), and the words themselves: the last full notes and what
 * was added at prompts since, which the page shows the person ("What this conversation was told").
 */
export interface Told extends NotesTold {
  said?: Said
}

/** The words a conversation was told: the last full notes, and each change told at a prompt after them. */
export interface Said {
  start: { at: number; text: string }
  changes: { at: number; text: string }[]
}

/** How many changes after the last full notes are kept to show. */
const SAID_CHANGES = 20

/** How often, and how far apart, a filing waits for Claude Code's record of a prompt just sent. */
const FILE_TRIES = 10
const FILE_EVERY = 500

/**
 * This module, as the notes name it: it is not listed among the modules around its own session, and
 * its door is where "Research complete" is said. The words themselves are the protocol's
 * (`sessionNotes`), the same for every module that runs agent sessions.
 */
export const SELF = { module: ID, name: 'Claude', door: 'kehikko-claude' } as const

/**
 * What a session is told about "Research complete" (research.ts): how it says that a finished turn,
 * or a subagent's, was research. A subagent whose description reads as research is noticed anyway.
 */
export const RESEARCH_LINE = researchLine(SELF)

export function readTold(file: string): Told | null {
  try {
    /* From memory once read (keptTexts.ts): asked at every prompt and between tool calls. */
    const said = JSON.parse(readKept(file) ?? '') as { key?: unknown; version?: unknown; modules?: unknown; absent?: unknown; names?: unknown; said?: unknown; kehikkoSkills?: unknown; lines?: unknown; act?: unknown; versions?: unknown; host?: unknown; board?: unknown }
    const ids = (list: unknown): string[] | null => (Array.isArray(list) ? list.filter((one): one is string => typeof one === 'string') : null)
    const names = said.names && typeof said.names === 'object' && !Array.isArray(said.names) ? Object.fromEntries(Object.entries(said.names).filter((pair): pair is [string, string] => typeof pair[1] === 'string')) : undefined
    return {
      key: typeof said.key === 'string' ? said.key : null,
      /* A record kept before the notes had a version has none: the protocol reads that as the old wording, so the full new notes are said once. */
      ...(typeof said.version === 'number' && Number.isFinite(said.version) ? { version: said.version } : {}),
      modules: ids(said.modules),
      ...(said.absent !== undefined ? { absent: ids(said.absent) } : {}),
      ...(names ? { names } : {}),
      ...(marks(said.kehikkoSkills) ? { kehikkoSkills: marks(said.kehikkoSkills)! } : {}),
      /* What each module said to agents, and the versions told (protocol 2.50.0, 2.62.0): kept, or a reworded line or an update is never told. */
      ...(marks(said.lines) ? { lines: marks(said.lines)! } : {}),
      ...(typeof said.act === 'boolean' ? { act: said.act } : {}),
      ...(marks(said.versions) ? { versions: marks(said.versions)! } : {}),
      ...(typeof said.host === 'string' ? { host: said.host } : {}),
      /* What it was told of the notice board (protocol 2.114.0): kept, or the whole board is said again at every prompt. */
      ...(boardToldOf(said.board) ? { board: boardToldOf(said.board)! } : {}),
      ...(saidOf(said.said) ? { said: saidOf(said.said)! } : {}),
    }
  } catch {
    return null
  }
}

/** The kehikko's skills a conversation was told of, by name with each text's mark (protocol 2.53.0); null when none were kept. */
function marks(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  return Object.fromEntries(Object.entries(raw).filter((pair): pair is [string, string] => typeof pair[1] === 'string').slice(0, 64))
}

/** What a conversation was told of the notice board (the protocol's `BoardTold`): each notice's `rev` by id, the overlaps, the notices it was warned of. Null when none was kept. */
export function boardToldOf(raw: unknown): BoardTold | null {
  const it = raw as { notices?: unknown; overlaps?: unknown; warned?: unknown } | null
  if (!it || typeof it !== 'object' || !it.notices || typeof it.notices !== 'object' || Array.isArray(it.notices)) return null
  return {
    notices: Object.fromEntries(Object.entries(it.notices).filter((pair): pair is [string, number] => Number.isInteger(pair[1]))),
    overlaps: Array.isArray(it.overlaps) ? it.overlaps.filter((one): one is string => typeof one === 'string') : [],
    warned: Array.isArray(it.warned) ? it.warned.filter((one): one is number => Number.isInteger(one) && one >= 1).slice(-NOTICE_LIMITS.WARNED) : [],
  }
}

const text = (one: unknown): { at: number; text: string } | null => {
  const it = one as { at?: unknown; text?: unknown } | null
  return it && typeof it.at === 'number' && typeof it.text === 'string' ? { at: it.at, text: it.text } : null
}

function saidOf(raw: unknown): Said | null {
  const it = raw as { start?: unknown; changes?: unknown } | null
  const start = it ? text(it.start) : null
  if (!start) return null
  return { start, changes: Array.isArray(it!.changes) ? it!.changes.flatMap((one) => text(one) ?? []).slice(-SAID_CHANGES) : [] }
}

/** What the conversation behind a token was last told, in words, to show the person; null when nothing is kept. */
export function toldWords(file: string): Said | null {
  return readTold(file)?.said ?? null
}

/**
 * Known at once, and written after a quiet without holding the thread (keptTexts.ts): a burst of tool calls is one
 * write, and the same again is none. Not written: the next prompt says it again, which is the most that costs.
 */
function writeTold(file: string, told: Told): void {
  keepLater(file, JSON.stringify(told))
}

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
  if (!(await needs.program.settled(projectPath, session, 0))) return false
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
  if (await autoFile(projectPath, place, session, token, needs, placeless)) return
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

  /* Where it belongs now: the record's say, else where it was started (it is filed there at its first prompt). */
  const read = readPlaces(projectPath)
  const places = read.ok ? read.value : null
  const home = places ? homeOf(places, session) : null
  const entry = places && Object.hasOwn(places.sessions, session) ? places.sessions[session] : undefined
  const place = home && places ? named(home, places, started.place) : entry?.detached || entry?.ignored ? null : started.place
  const key = place ? placeKey(place) : null

  const kehikko = place?.kehikko && 'key' in place.kehikko ? place.kehikko.key : null
  const answer = place ? await needs.host({ projectPath, projectId: started.projectId, token, kehikko, messages: true, notices: true }).catch(() => null) : null
  const hostDoor = answer?.doors.find((door) => door.module === 'kehikko')?.name ?? null
  /* The guards of the modules placed there (protocol 2.61.0), for the Bash hook: asked anyway, kept fresh at every prompt. */
  if (answer) needs.keepGuards?.(token, answer.guards ?? [])
  /* What the host had for it is handed now; between tool calls it waits for a knock or the minute again. */
  if (answer) needs.between?.told(token)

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
  const at = Date.now()
  const said: Said = notes.kind === 'start' || !told?.said ? { start: { at, text }, changes: [] } : { start: told.said.start, changes: [...told.said.changes, { at, text }].slice(-SAID_CHANGES) }
  writeTold(file, { ...notes.told, said })
  return { hookSpecificOutput: { hookEventName: event, additionalContext: note ? `${text}\n\n${note}` : text } }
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
  const read = readPlaces(projectPath)
  const places = read.ok ? read.value : null
  const home = places ? homeOf(places, session) : null
  const entry = places && Object.hasOwn(places.sessions, session) ? places.sessions[session] : undefined
  const place = home && places ? named(home, places, started.place) : entry?.detached || entry?.ignored ? null : started.place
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
  if (answer) needs.keepGuards?.(token, answer.guards ?? [])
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
