import { mkdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { mkdir, realpath, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'

import { KEHIKOT_DIR, kehikotDir, messageChoicesSchema, moduleDir, moduleFile, taskStepSchema, within } from 'kehikot-module-protocol'

import type { CutOff } from './cutoff.ts'
import { foldersOf, refusedFolders } from './folders.ts'
import { ID } from './manifest.ts'
import type { SpaceStep } from './spaces.ts'
import { foldPlaces, letGoOf, writtenPlaces } from 'kehikot-agent-kit/record/places'
import { currentAt, frozen, listedAt } from 'kehikot-agent-kit/record/reads'
import { folderOf } from 'kehikot-agent-kit/serve/folder'
import { restartOf } from 'kehikot-agent-kit/record/restart'
import { AGENT_DEFAULTS, agentSettingsOf, type AgentSettings } from 'kehikot-agent-kit/serve/settings'

import { KeptFiles } from './keptFiles.ts'
import { SETTINGS as FIELDS } from './settings.ts'
import { isKehikkoKey, placeKey, readPlaceKey, sortedParts, spaceKeyOf, type Place } from './place.ts'

/** A place token's spelling (protocol 2.4.0, `PLACE_TOKEN`). Written out here until the protocol pin moves. */
export const PLACE_TOKEN = /^[A-Za-z0-9_-]{22,64}$/

/**
 * Which session belongs to which place, kept inside the project it is about:
 * `<project>/.kehikot/claude/places.json`.
 *
 *     {
 *       "version": 1,
 *       "places": {
 *         "thesis/methods:kehikot.claude": {
 *           "epic": "thesis",
 *           "parts": ["methods", "results"],
 *           "kehikko": { "key": "4072c9e5", "id": 3, "name": "writing" },
 *           "sessions": ["6f0c…", "a41e…"],
 *           "current": "a41e…"
 *         }
 *       },
 *       "sessions": {
 *         "6f0c…": { "added": "2026-10-12T14:03:11.000Z", "label": "tighten the methods…", "lastActive": "2026-10-12T15:40:02.000Z" }
 *       }
 *     }
 *
 * ## What is in it, and why each thing
 *
 * - **The key** is `placeKey`: the space's instance key (protocol 2.133.0,
 *   `billing/sign-in:kehikot.claude`, `:kehikot.claude` for the root), at any
 *   depth, never the kehikko. It is what is looked up.
 * - **The names beside it** (`epic`, `parts`, the kehikko it was last on, by
 *   key or row number, and its `name`) are for a person reading the file, for
 *   the list an agent is given and for what a conversation is told of its
 *   place. Never compared.
 * - **A session's `label` and `lastActive`** are what Claude Code's own record
 *   said the last time this module looked, so the list can be drawn from this
 *   file alone — for a session whose transcript has since been cleaned away,
 *   and for an agent asking through the MCP door.
 *
 * A session may be listed under several places: attaching one to a second
 * place does not take it from the first.
 *
 * ## What is NOT in it
 *
 * A session that does not exist. An id is written here once the program has a
 * record for it and not before — a session that was opened, shown a sign-in
 * screen, and closed again was never a session, and a record of it would be a
 * row that can never be resumed. Until then it is held in memory by `live.ts`.
 * And nothing of a transcript beyond the one line used as a label.
 *
 * ## A part or a kehikko that is deleted
 *
 * Its key can no longer be reached, because the host will never name that
 * combination again. Nothing is deleted on that account: the entry stays in
 * the file, readable, and its sessions stay in Claude Code's own records for
 * the folder — which is where "attach an existing session" lists them from,
 * for every other place in the project. A rename changes nothing at all, since
 * a rename does not change a key.
 *
 * ## A place is its space's, and files written before
 *
 * A conversation is the space's, not the kehikko's (protocol 2.133.0): a space
 * that swaps its kehikko finds the same conversations, its own and the one last
 * open, at every depth of the space tree. Older releases filed a place under its
 * epic, its parts and its kehikko (`epic=a;parts=b;kehikko=3`, `…;kehikko=key:4072c9e5`,
 * `…;kehikko=-`). Those entries are found lazily (`foldPlaces`, the agent kit's): read, every
 * older entry of a space with no entry of its own makes one — the sessions of
 * all of them, the most recently active entry's first, its current and own
 * conversation kept. The older entries stay in the file untouched (`filed`),
 * written back beside the space's, so nothing is lost and an older release
 * still reads them. Once the space has its own entry they are not folded again.
 *
 * ## What travels with the project, and what does not
 *
 * This file is in the project, and the sessions it names are not: a session
 * is a transcript in Claude Code's own folder on the computer where it ran.
 * On another computer — or on this one, after Claude Code has cleaned an old
 * transcript away — the file names a session there is no record of. Such an
 * id is never removed here on that account (the other computer still has
 * it), and never started: `doors.ts` marks it `missing`, the list shows it
 * muted, and `live.ts` refuses to open it rather than start a new
 * conversation under an old one's id.
 *
 * Because it means so little elsewhere, and holds the first line of what
 * somebody asked, the file is NOT shared by default: the first write puts a
 * `.gitignore` beside it naming it, the way the host does for its tracker
 * reading in its own folder (`.kehikot/host/`, `.kehikot/kehikko/` before protocol 2.2.0). Written only when there is none, so a
 * person who empties it to share the file is not overruled.
 *
 * ## One writer at a time, with nothing awaited in the middle
 *
 * The record is held in memory, and that is what is true (`keptFiles.ts`): read
 * from the file once, and again only when something outside this module
 * changes the file. Every change is read-modify-write of the record in memory,
 * synchronous from the read to the change. That is the whole of the locking:
 * this server is one process on one thread, so two changes cannot interleave
 * unless one of them yields between reading and changing — and one that did
 * would put back a copy missing whatever the other had added. So nothing that
 * changes it is `async`, and the test that fires many writes at once is the
 * one to keep green if that ever changes. The FILE is written after, off the
 * way to any answer: once per burst of changes, a temporary file renamed over
 * it, one write at a time.
 *
 * There is no default project. With no `projectPath` every read is empty and
 * every write refused: a guessed folder is one where work is written and
 * never seen again. Both sides are realpath'd before the containment check,
 * so a `.kehikot` that is a symlink out of the project is refused rather than
 * followed.
 */
export const FILE = 'places'
export const WHERE = `<project>/${KEHIKOT_DIR}/claude/${FILE}.json`

export interface PlaceEntry {
  epic: string | null
  parts: string[]
  /**
   * The kehikko, as a person reads it. With a `key`, that is what the place is
   * filed under and `id` is only the row number a host last called it by.
   * Without one, the place is filed under `id` (an older host).
   */
  kehikko: { key?: string; id?: number; name: string } | null
  sessions: string[]
  /**
   * The session last open at this place: the one a person last chose, opened
   * or carried the conversation on in. Opened directly the next time, however
   * many others the place lists. One of `sessions`, or absent.
   */
  current?: string
  /**
   * The conversation that is this place's OWN: the one its frame names as
   * its own and goes back to. Set when the first conversation is started here,
   * and by a person's "Make this the kehikko's own". Viewing another one here
   * does not change it. One of `sessions`, or absent.
   */
  own?: string
}

export interface SessionEntry {
  /** When this module first recorded it. */
  added: string
  label: string
  lastActive: string | null
  /**
   * The place this conversation BELONGS to (a `placeKey`): what an agent in it
   * is told its place is (`my_place`). Written when it is started at a place,
   * when a person assigns or attaches it to one, and by "Make this the
   * kehikko's own" — never by merely viewing it somewhere. Absent: not yet
   * assigned.
   */
  home?: string
  /**
   * The token its sessions carry on every Kehikot door (protocol 2.4.0,
   * `PLACE_PARAM`): what a door hands back to find this record. Random, kept
   * with the conversation, carried on when Claude Code continues it under a
   * new id.
   */
  token?: string
  /**
   * How this module learnt of a conversation it did not start: Claude Code's
   * SessionStart hook (`hook`), or `claude agents --json` (`agents`). With no
   * `home`, it is listed as not yet assigned.
   */
  seen?: { via: 'hook' | 'agents'; at: string }
  /**
   * A person's say that this conversation is NOT a Kehikot one — a background
   * job, an agent's own run, something started for the computer and not for a
   * kehikko. Kept like an assignment, so it is never listed or asked about
   * again; assigning it later takes it back.
   */
  ignored?: { at: string }
  /**
   * When a person last took it off the place it belonged to (`detach`): from then on it belongs
   * where a person says, and this module never files it anywhere on its own again
   * (`autoFile` in context.ts). Cleared when a person assigns it.
   */
  detached?: string
  /**
   * Started or woken in the background (`claude --bg`) by this module: its saved options — the
   * name, the plugin folder and the doors file — are this module's, so it is woken with none
   * given (a flag would carry it on as a copy). See "The background" in program.ts.
   */
  background?: true
  /**
   * The project's other folders (`--add-dir`, folders.ts) among its saved options, when it was
   * started or carried on in the background with any. Woken with none given while they are still
   * the project's; carried on with the folders now when they are not.
   */
  folders?: string[]
  /**
   * Since when this module has seen it working, while it still is: cleared when its turn ends,
   * when it stops for the person, and when a person ends it here. Still set at the next start of
   * this module and not running: a restart cut it off mid-turn (see `recover` in live.ts). Only
   * kept for a conversation whose process this module holds: one in the background, or one it is a
   * view of, runs on when this module stops.
   */
  working?: string
  /**
   * When a person had it on screen while it was waiting for them: that question is not news, here or
   * after a restart (`needsYou` in live.ts). Cleared when it is next seen working or finished.
   */
  looked?: string
  /** Seen working or finishing at least once: it has had a turn, so a question from it is a real one (the kit's restart state). */
  turned?: true
  /**
   * A restart cut it off and it is to be resumed with the protocol's line when its place is next opened (the
   * kit's restart state, `resumeWhen`). Claude Code wakes a conversation in the background, so this module
   * resumes it at once and never writes the mark; one a module of another release wrote is kept.
   */
  resumeLine?: true
  /**
   * The state this module last saw it in, and since when (ms). What its Inbox item's `since` is
   * kept from, here and after a restart: the same state said again is the same item, never news
   * (`entered` in live.ts). Replaced when it moves to another state.
   */
  stated?: { state: 'working' | 'needs-you' | 'finished'; since: number }
  /** When this module last woke it after a restart had cut it off; `told` once the person has had it on screen. */
  resumed?: { at: string; told?: boolean }
  /**
   * Its background tasks that were cut off or failed, as its transcript says (cutoff.ts): read up
   * to `through` (ms), so each is said once; `open` until the person moves the conversation on.
   */
  cutOff?: { through: number; open: CutOff[] }
  /**
   * The decision its agent asked the person for and they have not answered: what its Inbox item is
   * made of (`recordRows` in live.ts), kept while the conversation is put away and after a restart.
   * `at` is the item's `since`: a dismissed one stays dismissed. Gone once the person answers.
   */
  decision?: KeptDecision
  /**
   * The step of a plan it was started for (`agent.tasks`'s `start`, protocol 2.117.0), as the host wrote it:
   * what `/api/kehikot/place` says beside its place (protocol 2.124.0), a hint the host checks against its
   * own record of the start. Written once, when the task starts.
   */
  step?: { module: string; epic: string; id: string }
  /**
   * It only reads (`agent.tasks`'s `start { prepare: true }`, protocol 2.126.0): every start and resume of it is held to
   * reading (`Program.readOnly`), whoever opens it and however. Written once, when the task starts; never taken away.
   */
  prepare?: true
  /**
   * Kehikot started it for a space (`agent.tasks`'s `start`): every start and resume of it is run in the permission mode
   * the person chose for those ("Permission mode for runs that spaces start", `Program.permits`), unless it only reads.
   * Written once, when the task starts; a conversation the person opened never has it.
   */
  task?: true
  /**
   * The folder it was started in (protocol 2.117.0, `agent.tasks`'s `start { folder }`): the space's worktree, by its
   * real path. Every lookup and every resume of it is in this folder (the kit's `serve/folder`); absent, the project's.
   * Written once, when it is born.
   */
  folder?: string
}

/** A question as it is kept: when it was asked, its whole text and its choices. */
export interface KeptDecision {
  at: number
  text: string
  choices: string[]
}

/**
 * A project's settings for this module: `<project>/.kehikot/claude/settings.json`. Changed only by a person,
 * in the page. The agent kit's shape, the same in every agent module (resume, model, other folders, the
 * protocol's three), and Claude Code's own status line.
 */
export interface Settings extends AgentSettings {
  /** Give a session started here this module's own status line when the person has none (default on). */
  statusLine: boolean
  /** The permission mode a conversation Kehikot starts for a space runs in (settings.ts, `SPACE_RUN_YOURS` for the person's own). */
  spaceRunMode: string
}

export interface Places {
  version: 1
  places: Record<string, PlaceEntry>
  sessions: Record<string, SessionEntry>
  /**
   * Entries filed under an older key (epic, parts and kehikko), by a release from before a place was its
   * space's instance (protocol 2.133.0). Kept in the file as they were and never looked up: what they held
   * is the space's entry now (`foldPlaces`). Not written as a field of its own — they go back into `places`.
   */
  filed?: Record<string, PlaceEntry>
}

/** A place with the names a person knows it by. */
export interface NamedPlace extends Place {
  /** What the kehikko is called now. Stored for reading, never compared. */
  kehikkoName?: string
  /** The host's row number for it today. Stored beside a key as a note, never compared. */
  kehikkoId?: number
  /**
   * What a person calls each of `parts`, in the same order. Never stored and
   * never compared: it is carried so that a notice can name the place in
   * words (see `Notice` in live.ts).
   */
  partNames?: string[]
  /** The space the host said the place is (`context.space`, root first): what it is filed under, by its ids, and named by. */
  space?: SpaceStep[]
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string }

const NO_PROJECT =
  'Nothing has said which project this is, so there is nowhere to keep anything. Open a project in the host, '
  + 'or send projectPath.'

const empty = (): Places => ({ version: 1, places: {}, sessions: {} })

/**
 * Everything recorded for one project. Empty when nothing has been yet.
 *
 * From memory (`kept` below): the file is read once, and again only when it changes outside this module. A
 * listing asks it for every conversation the project has (`recordedFolder`, through the kit's `inFolders`), and
 * every hook report and launch asks it too: reading and parsing the file on those paths held this process's one
 * thread, for seconds on a work computer whose antivirus scans every file opened. What is answered is the same
 * frozen value until the record changes: nothing may change it (`change` edits a copy of its own).
 */
export function readPlaces(projectPath: string | null | undefined): Result<Places> {
  const at = located(projectPath, FILE)
  return at.ok ? kept.readSync(at.value) : at
}

/**
 * The record of a project read from disk, asynchronously, if this process has not read it yet: what a caller that
 * can wait asks first, so that the synchronous reads after it are answered from memory.
 */
export async function primePlaces(projectPath: string | null | undefined): Promise<void> {
  const at = await locatedLater(projectPath, FILE)
  if (at.ok) await kept.read(at.value)
}

/** The sessions recorded for one place, in the order they were added. */
export function sessionsAt(places: Places, key: string): string[] {
  return Object.hasOwn(places.places, key) ? [...(places.places[key]?.sessions ?? [])] : []
}

/**
 * Every session id the record names, at any place or in its list of sessions.
 * What is looked for outside the project's own folder when the project was
 * renamed (`sessions` in program.ts).
 */
export function recordedIds(places: Places): string[] {
  return [...new Set([...Object.keys(places.sessions), ...Object.values(places.places).flatMap((place) => place?.sessions ?? [])])]
}

/**
 * Record that a session belongs to a place. Adding one that is already there
 * changes nothing but the names beside the key, which are brought up to date.
 */
export function attach(
  projectPath: string | null | undefined,
  place: NamedPlace,
  id: string,
  about: { label?: string; lastActive?: number } = {},
  now = Date.now(),
): Result<Places> {
  return change(projectPath, (places) => {
    const key = placeKey(place)
    const was = Object.hasOwn(places.places, key) ? places.places[key] : undefined
    places.places[key] = {
      epic: place.epic,
      parts: sortedParts(place.parts),
      kehikko: beside(place.kehikko, place.kehikkoName ?? was?.kehikko?.name ?? '', place.kehikkoId ?? was?.kehikko?.id),
      sessions: was?.sessions.includes(id) ? was.sessions : [...(was?.sessions ?? []), id],
      /* What was opened here last is what opens here next. */
      current: id,
      /* Viewing a conversation here does not make it the place's own: that is a person's say (`assign`). */
      ...(was?.own ? { own: was.own } : {}),
    }
    describe(places, id, about, now)
  })
}

/** The kehikko as it is written beside a key: tagged the way the place is, with the id as a note when keyed. */
function beside(kehikko: Place['kehikko'], name: string, seen?: number): PlaceEntry['kehikko'] {
  if (kehikko === null) return null
  if ('id' in kehikko) return { id: kehikko.id, name }
  return typeof seen === 'number' && Number.isSafeInteger(seen) ? { key: kehikko.key, id: seen, name } : { key: kehikko.key, name }
}

/**
 * Bringing an older file across to a kehikko's key — a step a page asked for once a host sent keys. Since
 * protocol 2.133.0 a place is filed by its space and an older entry is folded into its space's when the file
 * is read (`fold`), so it moves nothing and writes nothing; it still refuses what is not a key. `moved` is 0.
 */
export function rekey(
  projectPath: string | null | undefined,
  kehikko: { key: string; name: string; id?: number },
): Result<{ moved: number }> {
  if (!isKehikkoKey(kehikko.key)) return { ok: false, error: 'That is not a kehikko’s key.' }
  /* Looked at first without making a folder: most projects have nothing to move. */
  const read = readPlaces(projectPath)
  if (!read.ok) return read
  /* Since protocol 2.133.0 a place is filed by its space: an entry under a row number is folded into its space's
     when read (`fold`), so there is nothing left for this step to move. The door stays for pages that still ask. */
  return { ok: true, value: { moved: 0 } }
}

/**
 * A conversation that Claude Code carried on under a new id: wherever `from`
 * is listed, `to` takes its place — in the same position, and as the place's
 * current one where `from` was. `from` was a step behind the conversation and
 * opening it again would start another copy of an old point in it, so it is
 * not kept beside `to`. Its entry in `sessions` stays, as every entry does.
 */
export function follow(projectPath: string | null | undefined, from: string, to: string, about: { label?: string; lastActive?: number } = {}): Result<Places> {
  if (from === to) return readPlaces(projectPath)
  const read = readPlaces(projectPath)
  if (!read.ok) return read
  if (!Object.values(read.value.places).some((entry) => entry.sessions.includes(from))) {
    /* Disconnected: listed nowhere, and the conversation goes on disconnected under `to`. */
    return isDetached(read.value, from) ? stayDetached(projectPath, from, to) : read
  }
  return change(projectPath, (places) => {
    let moved = false
    for (const entry of Object.values(places.places)) {
      if (!entry.sessions.includes(from)) continue
      moved = true
      entry.sessions = [...new Set(entry.sessions.map((one) => (one === from ? to : one)))]
      if (entry.current === from) entry.current = to
      if (entry.own === from) entry.own = to
    }
    if (!moved) return false
    const was = Object.hasOwn(places.sessions, from) ? places.sessions[from] : undefined
    describe(places, to, { label: about.label || was?.label, lastActive: about.lastActive })
    /* The conversation goes on under `to`: where it belongs and its token go with it. */
    const now = places.sessions[to]!
    if (was?.home && !now.home) now.home = was.home
    if (was?.token && !now.token) now.token = was.token
    if (was?.step && !now.step) now.step = was.step
    /* A copy of a conversation that only read still only reads. */
    if (was?.prepare) now.prepare = true
    /* And one started for a space is still that space's run. */
    if (was?.task) now.task = true
    /* It goes on in the folder it ran in. */
    if (was?.folder && !now.folder) now.folder = was.folder
    /* Its question too: asked by the conversation, not by the step behind it. */
    if (was?.decision) {
      now.decision ??= was.decision
      delete was.decision
    }
    /* One token, one conversation: the step behind it gives it up. */
    if (was?.token && now.token === was.token) delete was.token
  })
}

/**
 * A disconnected conversation that goes on under a new id (carried on, `/clear`, `/resume`) stays
 * disconnected: `to` is marked as `from` was, unless somebody already said where `to` belongs.
 * Nothing is written when `from` is not disconnected.
 */
export function stayDetached(projectPath: string | null | undefined, from: string, to: string): Result<Places> {
  const read = readPlaces(projectPath)
  if (!read.ok) return read
  if (from === to || !isDetached(read.value, from)) return read
  const had = Object.hasOwn(read.value.sessions, to) ? read.value.sessions[to] : undefined
  if (had?.home || had?.detached) return read
  return change(projectPath, (places) => {
    const was = places.sessions[from]!
    describe(places, to, { label: was.label })
    places.sessions[to]!.detached = was.detached
    if (was.token && !places.sessions[to]!.token) {
      places.sessions[to]!.token = was.token
      delete was.token
    }
  })
}

/**
 * The token goes with the process: a conversation switched to under a running one (`/clear`, `/resume` of
 * another) takes the token of the one it left, unless it has its own, so the place a token names after the
 * run ends is the conversation it ran last — the one its Inbox items named. One token, one conversation:
 * `from` gives it up. Carried on (`follow`) and disconnected (`stayDetached`) hand it over the same way.
 * Nothing is written when there is nothing to hand.
 */
export function passToken(projectPath: string | null | undefined, from: string, to: string): Result<Places> {
  const read = readPlaces(projectPath)
  if (!read.ok) return read
  const sessions = read.value.sessions
  const was = Object.hasOwn(sessions, from) ? sessions[from] : undefined
  const now = Object.hasOwn(sessions, to) ? sessions[to] : undefined
  if (from === to || !was?.token || !now || now.token) return read
  return change(projectPath, (places) => {
    places.sessions[to]!.token = places.sessions[from]!.token
    delete places.sessions[from]!.token
  })
}

/* ------------------------------------------------------------------------ *
 * Where a conversation belongs, and a place's own
 * ------------------------------------------------------------------------ */

/**
 * The place a conversation belongs to, as the record says — or null. A file
 * written before `home` existed says it too, when it can be read as a fact:
 * the one place that lists the conversation, or, of several, the one place
 * that has it as its last open. Anything else is not assigned: never guessed.
 * One a person disconnected (`detached`) and nobody assigned since belongs
 * nowhere: no listing is read for it.
 */
export function homeOf(places: Places, id: string): string | null {
  const entry = Object.hasOwn(places.sessions, id) ? places.sessions[id] : undefined
  const said = entry?.home
  if (said && Object.hasOwn(places.places, said)) return said
  /* A person took it off its place: it belongs nowhere, whatever an older listing still says. */
  if (entry?.detached) return null
  const listing = listedAt(places, id)
  if (listing.length === 1) return listing[0]!
  const current = listing.filter((key) => places.places[key]!.current === id)
  return current.length === 1 ? current[0]! : null
}

/*
 * Which places list each conversation (`listedAt`), and which have it as their `current` (`currentAt`), in the
 * record's order: the agent kit's (`record/reads`), indexed once per version of a shared frozen record and scanned
 * for a copy of a caller's own (`change`). A listing and a delivery look ask them for every conversation of the
 * project; scanning every place for every conversation grew with the square of the project.
 */
export { currentAt, listedAt }

/**
 * The place a key names, with its kehikko: off an older key, else the one written beside the space's entry —
 * the kehikko it was last on, what a host and an agent are still told (protocol 2.133.0 files by the space).
 * Null for anything that is not a key.
 */
export function placeAt(places: Places | null | undefined, key: string): (Omit<Place, 'space'> & { space: SpaceStep[] }) | null {
  const place = readPlaceKey(key)
  if (!place) return null
  if (place.kehikko !== null) return place
  const entry = places && Object.hasOwn(places.places, key) ? places.places[key] : undefined
  return { ...place, kehikko: besideOf(entry?.kehikko) }
}

/** A place's own conversation: the one it says, or — in a file from before `own` — its last open. */
export function ownOf(places: Places, key: string): string | null {
  const entry = Object.hasOwn(places.places, key) ? places.places[key] : undefined
  return entry?.own ?? entry?.current ?? null
}

/** The conversation a token was given to, and where it belongs. Null for a token the record does not hold. */
export function byToken(places: Places, token: string): { id: string; home: string | null } | null {
  if (!PLACE_TOKEN.test(token)) return null
  for (const [id, entry] of Object.entries(places.sessions)) if (entry.token === token) return { id, home: homeOf(places, id) }
  return null
}

/**
 * The conversations the record has seen and that belong nowhere: started
 * outside, reported, not yet assigned — and not said to be no Kehikot
 * conversation at all (`ignore`).
 */
export function unassigned(places: Places): string[] {
  return Object.entries(places.sessions)
    .filter(([id, entry]) => entry.seen && !entry.ignored && !homeOf(places, id))
    .map(([id]) => id)
}

/**
 * A person's say: this conversation is not a Kehikot one. Recorded on its
 * entry (`ignored`), so it stays out of every list and every Inbox count
 * through restarts, and a later report of it changes nothing. Refused for one
 * that belongs to a place: that is undone by taking it off the place.
 */
export function ignore(projectPath: string | null | undefined, id: string, now = Date.now()): Result<Places> {
  const read = readPlaces(projectPath)
  if (!read.ok) return read
  const home = homeOf(read.value, id)
  if (home) return { ok: false, error: 'That conversation belongs to a place already; take it off that place instead.' }
  if (Object.hasOwn(read.value.sessions, id) && read.value.sessions[id]!.ignored) return read
  return change(projectPath, (places) => {
    describe(places, id, {}, now)
    places.sessions[id]!.ignored = { at: new Date(now).toISOString() }
  })
}

/**
 * A conversation STARTED at a place: it belongs there from the first moment,
 * it is the place's own when the place had none, and it keeps its token.
 */
export function born(
  projectPath: string | null | undefined,
  place: NamedPlace,
  id: string,
  token: string | null,
  about: { label?: string; lastActive?: number; step?: { module: string; epic: string; id: string }; prepare?: boolean; task?: boolean; folder?: string | null } = {},
  now = Date.now(),
): Result<Places> {
  return change(projectPath, (places) => {
    describe(places, id, about, now)
    const entry = places.sessions[id]!
    if (token && PLACE_TOKEN.test(token)) entry.token = token
    if (about.step) entry.step = { module: about.step.module, epic: about.step.epic, id: about.step.id }
    if (about.prepare) entry.prepare = true
    if (about.task) entry.task = true
    const folder = folderOf({ folder: about.folder }).folder
    if (folder) entry.folder = folder
    /* A disconnected one opened again at a place is not started there: it stays disconnected. */
    if (isDetached(places, id)) return
    listAt(places, place, id)
    const key = placeKey(place)
    if (!entry.home) entry.home = key
    if (!places.places[key]!.own) places.places[key]!.own = id
  })
}

/**
 * A person's say: this conversation belongs to this place — by assigning one
 * that belonged nowhere, or by "Make this the kehikko's own". `own: true`
 * also makes it the place's own conversation. Written as asked; the place it
 * belonged to before keeps it in its list.
 */
export function assign(
  projectPath: string | null | undefined,
  place: NamedPlace,
  id: string,
  options: { own?: boolean; label?: string; lastActive?: number; leaving?: string | null } = {},
  now = Date.now(),
): Result<Places> {
  return change(projectPath, (places) => {
    listAt(places, place, id)
    const key = placeKey(place)
    describe(places, id, { label: options.label, lastActive: options.lastActive }, now)
    places.sessions[id]!.home = key
    /* Re-filed from another place (`bring` with a `from`, Jalez/kehikko#817): that place lets it go. */
    if (options.leaving && options.leaving !== key) letGoOf(places, id, options.leaving)
    /* Assigning one that was said to be no Kehikot conversation is the person changing their mind. */
    delete places.sessions[id]!.ignored
    delete places.sessions[id]!.detached
    if (options.own || !places.places[key]!.own) places.places[key]!.own = id
  })
}

/** A conversation this module did not start, reported by Claude Code: listed as not yet assigned until somebody says. */
export function sighted(projectPath: string | null | undefined, id: string, via: 'hook' | 'agents', now = Date.now(), label = ''): Result<Places> {
  const read = readPlaces(projectPath)
  if (!read.ok) return read
  const had = Object.hasOwn(read.value.sessions, id) ? read.value.sessions[id] : undefined
  if (had?.seen || had?.ignored || homeOf(read.value, id)) return read
  return change(projectPath, (places) => {
    describe(places, id, { label }, now)
    places.sessions[id]!.seen = { via, at: new Date(now).toISOString() }
  })
}

/** Give a recorded conversation its token, when it has none. The token it has, either way. */
export function tokenFor(projectPath: string | null | undefined, id: string, fresh: () => string): string | null {
  const read = readPlaces(projectPath)
  if (!read.ok) return null
  const had = Object.hasOwn(read.value.sessions, id) ? read.value.sessions[id]?.token : undefined
  if (had) return had
  if (!Object.hasOwn(read.value.sessions, id)) return null
  const token = fresh()
  const written = change(projectPath, (places) => {
    places.sessions[id]!.token = token
  })
  return written.ok ? token : null
}

/** The place's entry with `id` in its list, made when there is none: what `attach` does, without the `current`. */
function listAt(places: Places, place: NamedPlace, id: string): void {
  const key = placeKey(place)
  const was = Object.hasOwn(places.places, key) ? places.places[key] : undefined
  places.places[key] = {
    epic: place.epic,
    parts: sortedParts(place.parts),
    kehikko: beside(place.kehikko, place.kehikkoName ?? was?.kehikko?.name ?? '', place.kehikkoId ?? was?.kehikko?.id),
    sessions: was?.sessions.includes(id) ? was.sessions : [...(was?.sessions ?? []), id],
    current: id,
    ...(was?.own ? { own: was.own } : {}),
  }
}

/**
 * A person's say: this conversation is disconnected from its kehikko (the container's "Disconnect",
 * `/kehikot-here off`). It is taken off EVERY place's list — an older listing would otherwise be
 * read as its home (`homeOf`) — and marked `detached`, so that nothing files it anywhere again on
 * its own: not a reopen (`remember` in live.ts), not a live run (the doors' list), not a new id
 * (`follow`, `moveTo`). Only an explicit `assign` clears the mark. The session itself, and its
 * entry here, are kept.
 */
export function detach(projectPath: string | null | undefined, key: string, id: string): Result<Places> {
  if (!readPlaceKey(key)) return { ok: false, error: 'That is not a place this module wrote.' }
  return disconnect(projectPath, id)
}

/** What `detach` does, for a conversation whatever place it is on: off every list, no home, `detached`. */
export function disconnect(projectPath: string | null | undefined, id: string, now = Date.now()): Result<Places> {
  return change(projectPath, (places) => {
    for (const entry of Object.values(places.places)) {
      entry.sessions = entry.sessions.filter((one) => one !== id)
      if (entry.current === id) delete entry.current
      if (entry.own === id) delete entry.own
    }
    describe(places, id, {}, now)
    const session = places.sessions[id]!
    delete session.home
    session.detached = new Date(now).toISOString()
  })
}

/** Whether a person disconnected this conversation and nobody has assigned it since. */
export function isDetached(places: Places, id: string): boolean {
  return Boolean(Object.hasOwn(places.sessions, id) && places.sessions[id]!.detached && !places.sessions[id]!.home)
}

/**
 * Bring what is known about a recorded session up to date. Does nothing —
 * and writes nothing — for a session no place lists, or when nothing differs.
 */
export function note(
  projectPath: string | null | undefined,
  id: string,
  about: { label?: string; lastActive?: number },
): Result<Places> {
  const read = readPlaces(projectPath)
  if (!read.ok) return read
  const was = Object.hasOwn(read.value.sessions, id) ? read.value.sessions[id] : undefined
  if (!was) return read
  const label = about.label || was.label
  const lastActive = about.lastActive ? new Date(about.lastActive).toISOString() : was.lastActive
  if (label === was.label && lastActive === was.lastActive) return read
  return change(projectPath, (places) => describe(places, id, about))
}

function describe(places: Places, id: string, about: { label?: string; lastActive?: number }, now = Date.now()): void {
  const was = Object.hasOwn(places.sessions, id) ? places.sessions[id] : undefined
  places.sessions[id] = {
    added: was?.added ?? new Date(now).toISOString(),
    label: about.label || was?.label || '',
    lastActive: about.lastActive ? new Date(about.lastActive).toISOString() : (was?.lastActive ?? null),
    ...(was?.home ? { home: was.home } : {}),
    ...(was?.token ? { token: was.token } : {}),
    ...(was?.seen ? { seen: was.seen } : {}),
    ...(was?.ignored ? { ignored: was.ignored } : {}),
    ...(was?.detached ? { detached: was.detached } : {}),
    ...(was?.background ? { background: was.background } : {}),
    ...(was?.folders?.length ? { folders: was.folders } : {}),
    ...(was?.working ? { working: was.working } : {}),
    ...(was?.looked ? { looked: was.looked } : {}),
    ...restartOf(was),
    ...(was?.stated ? { stated: was.stated } : {}),
    ...(was?.resumed ? { resumed: was.resumed } : {}),
    ...(was?.cutOff ? { cutOff: was.cutOff } : {}),
    ...(was?.decision ? { decision: was.decision } : {}),
    ...(was?.step ? { step: was.step } : {}),
    ...(was?.prepare ? { prepare: true as const } : {}),
    ...(was?.task ? { task: true as const } : {}),
    ...(was?.folder ? { folder: was.folder } : {}),
  }
}

/**
 * Change what is kept about one recorded session — its background, working, resumed and cut-off
 * marks — and write only when `edit` says it changed something. Nothing for a session the record
 * does not hold.
 */
export function markSession(projectPath: string | null | undefined, id: string, edit: (entry: SessionEntry) => boolean): Result<Places> {
  const read = readPlaces(projectPath)
  if (!read.ok) return read
  if (!Object.hasOwn(read.value.sessions, id)) return read
  /* Asked of a copy first, so that a change of nothing writes nothing. */
  const trial = structuredClone(read.value.sessions[id]!)
  if (!edit(trial)) return read
  return change(projectPath, (places) => {
    if (!Object.hasOwn(places.sessions, id)) return false
    return edit(places.sessions[id]!)
  })
}

/** `markSession` for several sessions at once: one write for all of them. */
export function markSessions(projectPath: string | null | undefined, edits: ReadonlyMap<string, (entry: SessionEntry) => boolean>): Result<Places> {
  if (edits.size === 0) return readPlaces(projectPath)
  return change(projectPath, (places) => {
    let changed = false
    for (const [id, edit] of edits) if (Object.hasOwn(places.sessions, id) && edit(places.sessions[id]!)) changed = true
    return changed
  })
}

const SETTINGS = 'settings'

const DEFAULTS: Settings = { resumeCutOff: AGENT_DEFAULTS.resumeCutOff, model: AGENT_DEFAULTS.model, statusLine: true, folders: [], wakeOnMessages: AGENT_DEFAULTS.wakeOnMessages, actOnMessages: AGENT_DEFAULTS.actOnMessages, remindTurnEnd: AGENT_DEFAULTS.remindTurnEnd, spaceRunMode: 'auto' }

/** Settings as written: each declared key the default where it is not what it could be; the folders each one that could be one (`foldersOf`). */
function settingsOf(raw: unknown): Settings {
  return agentSettingsOf(raw, FIELDS, foldersOf, DEFAULTS)
}

/** A project's settings for this module, the defaults where the file says nothing. */
export function readSettings(projectPath: string | null | undefined): Settings {
  const said = settingsSaid(projectPath)
  return said === null ? { ...DEFAULTS, folders: [] } : settingsOf(said)
}

/** Why each folder on the project's list that is refused is refused (folders.ts): what a session started now is told it was not given. */
export function readRefusedFolders(projectPath: string | null | undefined): string[] {
  const said = settingsSaid(projectPath) as { folders?: unknown } | null
  return said === null ? [] : refusedFolders(said?.folders)
}

/** What the settings file says, as it says it, from memory (`settingsKept`); null for no file, or one that does not read. */
function settingsSaid(projectPath: string | null | undefined): unknown {
  const at = located(projectPath, SETTINGS)
  if (!at.ok) return null
  const read = settingsKept.readSync(at.value)
  return read.ok ? read.value : null
}

/**
 * Write a project's settings, whole: a key not given is kept as the file says it. A person's press in the page is
 * the only caller; true at once, and on disk once `settingsWritten` settles, which the press's answer waits for.
 */
export function writeSettings(projectPath: string | null | undefined, settings: Partial<Settings>): Result<Settings> {
  const at = located(projectPath, SETTINGS)
  if (!at.ok) return at
  const whole = settingsOf({ ...readSettings(projectPath), ...settings })
  /* A press that changes nothing writes nothing (`KeptFiles` compares the bytes). */
  settingsKept.set(at.value, whole)
  return { ok: true, value: whole }
}

/** The project's settings on disk as they are held, written now if a write was waiting; the error when they could not be. */
export async function settingsWritten(projectPath: string | null | undefined): Promise<Result<null>> {
  const at = await locatedLater(projectPath, SETTINGS)
  if (!at.ok) return at
  try {
    await settingsKept.written(at.value)
  } catch (error) {
    return { ok: false, error: said(error) }
  }
  return { ok: true, value: null }
}

const said = (error: unknown) => (error instanceof Error ? error.message : String(error))
const failed = (file: string, error: unknown) => console.error(`%s: %s could not be written: %s`, ID, file, said(error))

/**
 * The record, held in memory as what is true and written behind every answer (`keptFiles.ts`): read once, again
 * only when the file changes outside this module, written once per burst of changes, a temporary file renamed over
 * it, never two writes at once, and no write of what the file already holds. A work machine's antivirus scans every
 * file opened or changed. What is still to be written is written when the process exits.
 */
const kept = new KeptFiles<Places>({
  parse: (text) => frozen(tidy(JSON.parse(text))),
  empty: () => frozen(empty()),
  text: (value) => `${JSON.stringify(writtenPlaces(value), null, 2)}\n`,
  unreadable: (file) => `${file} is not readable JSON. Nothing was changed; fix or remove the file.`,
  prepare: async (file) => {
    await madeLater(file)
    await unsharedLater(file)
  },
  prepareSync: (file) => {
    made(file)
    unshared(file)
  },
  failed,
})

/** The settings, the same way: a person's press changes them, and every launch reads them. */
const settingsKept = new KeptFiles<unknown>({
  parse: (text) => frozen(JSON.parse(text) as unknown),
  empty: () => null,
  text: (value) => `${JSON.stringify(value, null, 2)}\n`,
  unreadable: (file) => `${file} is not readable JSON.`,
  prepare: madeLater,
  prepareSync: made,
  failed,
})

process.on('exit', () => {
  kept.flushSync()
  settingsKept.flushSync()
})

/** Everything changed written now, and every write under way finished: for a test that reads the file itself. */
export async function flushRecord(): Promise<void> {
  await Promise.all([kept.flush(), settingsKept.flush()])
}

/** Read a project's record and settings again from disk: what a change outside this module does, and what a test that edited them by hand asks. */
export async function rereadRecord(projectPath: string | null | undefined): Promise<void> {
  const record = located(projectPath, FILE)
  const settings = located(projectPath, SETTINGS)
  await Promise.all([record.ok ? kept.reread(record.value) : null, settings.ok ? settingsKept.reread(settings.value) : null])
}

/** How many record files have been written by this process: what a test holds a burst of changes to. */
export const recordWrites = {
  get count(): number {
    return kept.writes
  },
}

/**
 * Read, change — with no `await` anywhere between, on purpose (see the essay above). The change is the record in
 * memory at once; the file is written after (`kept`).
 */
function change(projectPath: string | null | undefined, edit: (places: Places) => void | boolean): Result<Places> {
  const at = located(projectPath, FILE)
  if (!at.ok) return at
  const read = kept.readSync(at.value)
  if (!read.ok) return read
  const mine = structuredClone(read.value) as Places
  /* An edit that answers false found nothing to do, and nothing is written. */
  if (edit(mine) === false) return { ok: true, value: mine }
  const value = frozen(mine)
  kept.set(at.value, value)
  return { ok: true, value }
}

/**
 * What the `.gitignore` beside the record says, when this module writes it.
 * See "What travels with the project" at the top.
 */
export const IGNORE = `# Which Claude Code session belongs to which place in this project.
#
# Not shared by default. The sessions themselves are on the computer where
# they ran (Claude Code's own folder, ~/.claude), so the list means little
# anywhere else, and it holds the first line of what was asked in each.
#
# To share it anyway, delete the two lines below and keep this file: it is
# only written when there is none.
${FILE}.json
${FILE}.json.*.tmp
`

/**
 * Put the `.gitignore` beside the record if the folder has none. A courtesy: failing to is not a reason to lose a
 * write. `wx`: only ever a new file. One that is there — a link included — is somebody's, and is left. There
 * already, or the folder cannot be written to — in which case the write after says so.
 */
async function unsharedLater(file: string): Promise<void> {
  await writeFile(join(dirname(file), '.gitignore'), IGNORE, { flag: 'wx' }).catch(() => {})
}

/** `unsharedLater`, when the process exits. */
function unshared(file: string): void {
  try {
    writeFileSync(join(dirname(file), '.gitignore'), IGNORE, { flag: 'wx' })
  } catch {
    /* As above. */
  }
}

/** How many times a record's text has been parsed in this process: what a test holds to the number of versions read. */
export const recordParses = {
  get count(): number {
    return kept.parses
  },
}

/**
 * What was read, in the shape this file promises. Anything that is not that
 * shape is left out rather than trusted: the file is in somebody's project
 * and may have been edited by hand, or by a release that wrote more.
 */
function tidy(raw: unknown): Places {
  const out = empty()
  if (typeof raw !== 'object' || raw === null) return out
  const { places, sessions } = raw as { places?: unknown; sessions?: unknown }
  if (typeof places === 'object' && places !== null) {
    for (const [key, value] of Object.entries(places)) {
      const place = readPlaceKey(key)
      if (!place || typeof value !== 'object' || value === null) continue
      const entry = value as { kehikko?: { key?: unknown; id?: unknown; name?: unknown } | null; sessions?: unknown; current?: unknown; own?: unknown }
      const seen = entry.kehikko?.id
      const listed: string[] = Array.isArray(entry.sessions) ? [...new Set(entry.sessions.filter((one): one is string => typeof one === 'string' && one.length > 0 && one.length <= 128))] : []
      out.places[key] = {
        epic: place.epic,
        parts: place.parts,
        /* Which kehikko is read off an older KEY. Of what is beside it only the name is taken, and the id as a note. A
           space's key names none (protocol 2.133.0): the kehikko it was last on is what is beside it. */
        kehikko: beside(place.kehikko ?? besideOf(entry.kehikko), typeof entry.kehikko?.name === 'string' ? entry.kehikko.name : '', typeof seen === 'number' ? seen : undefined),
        sessions: listed,
        ...(typeof entry.current === 'string' && listed.includes(entry.current) ? { current: entry.current } : {}),
        ...(typeof entry.own === 'string' && listed.includes(entry.own) ? { own: entry.own } : {}),
      }
    }
  }
  if (typeof sessions === 'object' && sessions !== null) {
    for (const [id, value] of Object.entries(sessions)) {
      if (!id || id.length > 128 || typeof value !== 'object' || value === null) continue
      const entry = value as {
        added?: unknown
        label?: unknown
        lastActive?: unknown
        home?: unknown
        token?: unknown
        seen?: { via?: unknown; at?: unknown }
        ignored?: { at?: unknown }
        detached?: unknown
        background?: unknown
        folders?: unknown
        working?: unknown
        looked?: unknown
        turned?: unknown
        resumeLine?: unknown
        stated?: { state?: unknown; since?: unknown }
        resumed?: { at?: unknown; told?: unknown }
        cutOff?: { through?: unknown; open?: unknown }
        decision?: { at?: unknown; text?: unknown; choices?: unknown }
        step?: unknown
        prepare?: unknown
        task?: unknown
        folder?: unknown
      }
      const via = entry.seen?.via
      const cut = cutOffOf(entry.cutOff)
      const decision = decisionOf(entry.decision)
      out.sessions[id] = {
        added: typeof entry.added === 'string' ? entry.added : '',
        label: typeof entry.label === 'string' ? entry.label.slice(0, 200) : '',
        lastActive: typeof entry.lastActive === 'string' ? entry.lastActive : null,
        ...(typeof entry.home === 'string' && readPlaceKey(entry.home) ? { home: entry.home } : {}),
        ...(typeof entry.token === 'string' && PLACE_TOKEN.test(entry.token) ? { token: entry.token } : {}),
        ...((via === 'hook' || via === 'agents') && typeof entry.seen?.at === 'string' ? { seen: { via, at: entry.seen.at } } : {}),
        ...(typeof entry.ignored?.at === 'string' ? { ignored: { at: entry.ignored.at } } : {}),
        ...(typeof entry.detached === 'string' ? { detached: entry.detached } : {}),
        ...(entry.background === true ? { background: true as const } : {}),
        ...(foldersOf(entry.folders).length ? { folders: foldersOf(entry.folders) } : {}),
        ...(typeof entry.working === 'string' ? { working: entry.working } : {}),
        ...(typeof entry.looked === 'string' ? { looked: entry.looked } : {}),
        ...restartOf(entry),
        ...((entry.stated?.state === 'working' || entry.stated?.state === 'needs-you' || entry.stated?.state === 'finished') &&
        typeof entry.stated.since === 'number' && Number.isSafeInteger(entry.stated.since) && entry.stated.since >= 0
          ? { stated: { state: entry.stated.state, since: entry.stated.since } }
          : {}),
        ...(typeof entry.resumed?.at === 'string' ? { resumed: { at: entry.resumed.at, ...(entry.resumed.told === true ? { told: true } : {}) } } : {}),
        ...(cut ? { cutOff: cut } : {}),
        ...(decision ? { decision } : {}),
        ...(stepOf(entry.step) ? { step: stepOf(entry.step)! } : {}),
        ...(entry.prepare === true ? { prepare: true as const } : {}),
        ...(entry.task === true ? { task: true as const } : {}),
        ...folderOf(entry),
      }
    }
  }
  /* A place is its space's instance (protocol 2.133.0): older entries are found under their space, nothing rewritten. */
  return { version: 1, ...foldPlaces(out, { spaceKeyOf }, (lead, sessions) => ({ ...lead, sessions })) }
}

/** The kehikko written beside a space's key, as a place holds one: by key, else by row number; none when neither reads. */
function besideOf(said: { key?: unknown; id?: unknown } | null | undefined): Place['kehikko'] {
  if (!said) return null
  if (isKehikkoKey(said.key)) return { key: said.key }
  return typeof said.id === 'number' && Number.isSafeInteger(said.id) ? { id: said.id } : null
}

/** A kept step as read back (`taskStepSchema`'s shape), or null for anything that is not one. */
function stepOf(raw: unknown): { module: string; epic: string; id: string } | null {
  const read = taskStepSchema.safeParse(raw)
  return read.success ? { module: read.data.module, epic: read.data.epic, id: read.data.id } : null
}

/** A kept question as read back, or null for anything that is not one. */
function decisionOf(raw: { at?: unknown; text?: unknown; choices?: unknown } | undefined): KeptDecision | null {
  if (!raw || typeof raw.at !== 'number' || !Number.isSafeInteger(raw.at) || raw.at < 0 || typeof raw.text !== 'string' || !raw.text.trim()) return null
  const choices = messageChoicesSchema.safeParse(raw.choices)
  return { at: raw.at, text: raw.text.slice(0, 1000), choices: choices.success ? choices.data : [] }
}

/** A cut-off mark as read back, or null for anything that is not one. At most eight tasks are kept open. */
function cutOffOf(raw: { through?: unknown; open?: unknown } | undefined): { through: number; open: CutOff[] } | null {
  if (!raw || typeof raw.through !== 'number' || !Number.isFinite(raw.through)) return null
  const open = Array.isArray(raw.open)
    ? raw.open.flatMap((one: unknown): CutOff[] => {
        const said = one as Partial<CutOff> | null
        if (!said || typeof said.at !== 'number' || typeof said.summary !== 'string' || (said.kind !== 'ended' && said.kind !== 'stopped' && said.kind !== 'failed')) return []
        return [{ at: said.at, kind: said.kind, summary: said.summary.slice(0, 200), tasks: typeof said.tasks === 'number' && said.tasks > 0 ? Math.min(99, Math.trunc(said.tasks)) : 1 }]
      })
    : []
  return { through: raw.through, open: open.slice(-8) }
}

/**
 * Where each project's files are, by the path a caller named the project with and the file's name: found and
 * checked once (`fileFor`), then known. The project each file is in, for the checks a write makes again (`made`).
 */
const where = new Map<string, string>()
const rootOf = new Map<string, string>()

/** A project's file `name`, checked to resolve inside the project: once, synchronously, for a caller that cannot wait. */
function located(projectPath: string | null | undefined, name: string): Result<string> {
  const asked = `${name}\n${typeof projectPath === 'string' ? projectPath : ''}`
  const known = where.get(asked)
  if (known) return { ok: true, value: known }
  const root = projectRoot(projectPath)
  if (!root.ok) return root
  return remembered(asked, root.value, fileFor(root.value, name, (path) => realOr(() => realpathSync(path))))
}

/** `located`, for a caller that can wait: nothing synchronous touches the disk. */
async function locatedLater(projectPath: string | null | undefined, name: string): Promise<Result<string>> {
  const asked = `${name}\n${typeof projectPath === 'string' ? projectPath : ''}`
  const known = where.get(asked)
  if (known) return { ok: true, value: known }
  const root = await projectRootLater(projectPath)
  if (!root.ok) return root
  const levels = levelsOf(root.value, name)
  const reals = new Map<string, string | null | undefined>()
  for (const path of levels) reals.set(path, await realpath(path).catch(realFailure))
  return remembered(asked, root.value, fileFor(root.value, name, (path) => reals.get(path)))
}

function remembered(asked: string, root: string, file: Result<string>): Result<string> {
  if (file.ok) {
    where.set(asked, file.value)
    rootOf.set(file.value, root)
  }
  return file
}

/** The folders a file of the project is under, outermost first, and the file. */
function levelsOf(root: string, name: string): string[] {
  return [kehikotDir(root)!, moduleDir(root, ID)!, moduleFile(root, ID, name)!]
}

/** A path resolved: its real path; null when it is not there; undefined when it is there and does not resolve. */
type Real = string | null | undefined
const realFailure = (error: { code?: string }): Real => (error?.code === 'ENOENT' ? null : undefined)
function realOr(resolve: () => string): Real {
  try {
    return resolve()
  } catch (error) {
    return realFailure(error as { code?: string })
  }
}

/**
 * A project's file, checked to resolve inside the project: the `.kehikot` folder, this module's folder in it and
 * the file, each where it is there. `real` resolves one path (`Real`). A link out of the project is refused
 * rather than followed.
 */
function fileFor(root: string, name: string, real: (path: string) => Real): Result<string> {
  const levels = levelsOf(root, name)
  for (const path of levels) {
    const resolved = real(path)
    if (resolved === null) continue
    if (resolved === undefined) return { ok: false, error: `${path} could not be resolved, so nothing is read or written through it.` }
    if (!within(root, resolved)) return { ok: false, error: `${path} resolves to ${resolved}, outside the project. Refused rather than followed.` }
  }
  return { ok: true, value: levels[2]! }
}

/**
 * Make the folder a write of `file` needs, checked again: the project still there (a write never makes the
 * project's own folder), and nothing on the way a link out of it — before making anything, and after.
 */
async function madeLater(file: string): Promise<void> {
  const root = rootOf.get(file)
  if (!root) throw new Error('no project is known for this file')
  const name = basename(file, '.json')
  const check = async () => {
    const reals = new Map<string, Real>()
    for (const path of levelsOf(root, name)) reals.set(path, await realpath(path).catch(realFailure))
    refuseOn(fileFor(root, name, (path) => reals.get(path)))
  }
  if ((await realpath(root).catch(() => null)) !== root) throw new Error(`the project is no longer at ${root}`)
  await check()
  await mkdir(dirname(file), { recursive: true })
  await check()
}

/** `madeLater`, when the process exits. */
function made(file: string): void {
  const root = rootOf.get(file)
  if (!root) throw new Error('no project is known for this file')
  const check = () => refuseOn(fileFor(root, basename(file, '.json'), (path) => realOr(() => realpathSync(path))))
  if (realOr(() => realpathSync(root)) !== root) throw new Error(`the project is no longer at ${root}`)
  check()
  mkdirSync(dirname(file), { recursive: true })
  check()
}

function refuseOn(checked: Result<string>): void {
  if (!checked.ok) throw new Error(checked.error)
}

/** The project's folder, resolved, or the sentence saying why it is not one. */
export function projectRoot(projectPath: string | null | undefined): Result<string> {
  const raw = rawProject(projectPath)
  if (!raw.ok) return raw
  try {
    const real = realpathSync(raw.value)
    if (!statSync(real).isDirectory()) return { ok: false, error: `"${raw.value}" is not a folder.` }
    return { ok: true, value: real }
  } catch {
    return { ok: false, error: `there is no folder at "${raw.value}" on this machine.` }
  }
}

/** `projectRoot`, for a caller that can wait: nothing synchronous touches the disk. */
export async function projectRootLater(projectPath: string | null | undefined): Promise<Result<string>> {
  const raw = rawProject(projectPath)
  if (!raw.ok) return raw
  try {
    const real = await realpath(raw.value)
    if (!(await stat(real)).isDirectory()) return { ok: false, error: `"${raw.value}" is not a folder.` }
    return { ok: true, value: real }
  } catch {
    return { ok: false, error: `there is no folder at "${raw.value}" on this machine.` }
  }
}

/** A project's path as given, checked for what can be checked without the disk. */
function rawProject(projectPath: string | null | undefined): Result<string> {
  const raw = typeof projectPath === 'string' ? projectPath.trim() : ''
  if (!raw) return { ok: false, error: NO_PROJECT }
  if (!isAbsolute(raw)) return { ok: false, error: `"${raw}" is not an absolute path.` }
  return { ok: true, value: raw }
}

/** Protocol 2.126.0: whether the record says this conversation only reads. False for one it does not hold, or cannot read. */
export function readsOnly(projectPath: string, id: string | null | undefined): boolean {
  if (!id) return false
  const read = readPlaces(projectPath)
  return read.ok && Object.hasOwn(read.value.sessions, id) && read.value.sessions[id]!.prepare === true
}

/** Whether the record says Kehikot started this conversation for a space (`task`). False for one it does not hold, or cannot read. */
export function startedForSpace(projectPath: string, id: string | null | undefined): boolean {
  if (!id) return false
  const read = readPlaces(projectPath)
  return read.ok && Object.hasOwn(read.value.sessions, id) && read.value.sessions[id]!.task === true
}

/**
 * The folder a recorded conversation was started in (`folder`, the kit's `folderOf`), or null: one started in the
 * project, or before a module took a folder. What the kit's `inFolders` asks of each conversation.
 */
export function recordedFolder(projectPath: string | null | undefined, id: string): string | null {
  const read = readPlaces(projectPath)
  if (!read.ok || !Object.hasOwn(read.value.sessions, id)) return null
  return read.value.sessions[id]!.folder ?? null
}
