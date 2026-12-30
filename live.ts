import { recoveryTarget, retainedKey } from './recovery.ts'
import { questionFilter, TELL_ENV, type UpgradeServer, noticeAsks, projectWatcher, SOCKET, TERM, SCROLLBACK, ASLEEP_FOR, CUTOFF_TAIL, RESUME_SETTING } from 'kehikot-agent-kit/serve/session-server'
import { CLOSED, opening as parseOpening, type Opening as Frame, type TaskFields, type Showing, type Follower as LiveFollower, type Metered as LiveMetered, type RunsOptions as LiveOptions, placementCache, onlyEntry } from 'kehikot-agent-kit/run/opening'
import { tailOfFile } from 'kehikot-agent-kit/record/live-files'
import { sessionActivity, rowPlace } from 'kehikot-agent-kit/record/activity'
import { deliverySessions } from 'kehikot-agent-kit/serve/delivery'
import { processRuns, type SessionRun, SessionLaunches } from 'kehikot-agent-kit/run/lifecycle'
import { releaseStart } from 'kehikot-agent-kit/record/attachment'
import { change as changeAttachment } from './recordStorage.ts'
import { attachedIds, AttachmentConflict } from 'kehikot-agent-kit/record/belong'
import { type DecisionRecord } from 'kehikot-agent-kit/run/decisions'
import { chatDecision, inboxDecisions, decisionRows, decisionPriority } from './decisions.ts'
import { OUT_OF_USAGE } from './events.ts'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { z } from 'zod'
import { writeKept } from './keptTexts.ts'

import { PREPARE_SAYS, projectFile, readProjectFile, type DoorPlace, type Held as RestartEnds, type DeliveryState, type KehikkoSkill, type RecordedPlaceResult, type SessionFacts, DECISION_EVENT, REFUSED_EVENT, RESUME_WINDOW_MS, cutOffByRestart, keepsCutOffMark, restartOf, resumeLine, RESEARCH_COMPLETE_EVENT, STALLED_EVENT, TURN_KINDS, refusalEnd, refusalOf, refusalWords, toldReply, turnEnd, turnQuestion, type Refusal as Refused, type TurnEnd, type TurnKind, type AgentMessage, type AgentTaskStopResult, type TaskStep, type PlacedGuard } from 'kehikot-module-protocol'
import { workFactsOf, WAKE_EVERY_MS, askHost, hostPlace as placeFromHost, HOST_DOOR_MODULE, isStableDoor, messageDelivery, mintTicket, pasted, sameTicket, startingHost, toolReporter, type DeliverySession } from 'kehikot-module-protocol/serve'

import { sessionServers } from 'kehikot-agent-kit/serve/sockets'
import type { PostingAsked } from 'kehikot-agent-kit/serve/posting'
import { Gauges } from './gauges.ts'
import { SPILL, spilling } from './screen.ts'
import { contextOf, readStatus, type Context, type Status } from './meter.ts'
import { limitsNow, mergeLimits, readLimits, type Limits } from './usage.ts'
import { olderKey, placeKey, spaceOf, readPlaceKey } from './place.ts'
import { isPlaceName, saidName as kitSaidName } from 'kehikot-agent-kit/serve/names'
import { ORPHANED, type Top } from 'kehikot-agent-kit/serve/top'
import { inFolders, resumeFolder, startFolder, type RunFolder } from 'kehikot-agent-kit/serve/folder'
import { checkFolder } from './runFolder.ts'
import { liveState } from 'kehikot-agent-kit/serve/live'
import { LiveRuns, type Notice, type Command } from 'kehikot-agent-kit/run/live'
import { FactsPush } from 'kehikot-agent-kit/serve/facts-push'
import { hadTurn } from 'kehikot-agent-kit/record/restart'
import { needsYouDetail, type Waiting } from 'kehikot-agent-kit/serve/needs-you'
import { placeSpace } from './spaces.ts'
import { cutOffs, cutOffWords, lastPrompt, lastPromptSaid, midTurn, type CutOff } from './cutoff.ts'
import { betweenTools } from 'kehikot-agent-kit/serve/between-tools'

import { SPACE_RUN_YOURS, modelFlags } from './settings.ts'
import { PROGRAM, headOf, home, recordFile, tailOf, type Active, type ActiveStatus, type Able, type Program, type Recorded, type Running, type State } from './program.ts'
import { PLACE_TOKEN, assign, attach, born,  readsOnly, startedForSpace, byToken, follow, homeOf,isDetached, isPlaceless, listedAt, placeAt, markSession, markSessions, note, ownOf, projectRoot, readPlaces, readRefusedFolders, readSettings, recordedFolder, recordedIds, sighted, tokenFor, type NamedPlace, type PlaceEntry, type Places, type SessionEntry } from './record.ts'
import { decisionReply, type AnswerWay } from 'kehikot-agent-kit/serve/told'
import { readKeptGuards, writeKeptGuards } from './restarted.ts'
import { deadSince, doorLogDir, doorLogStamp, readDoorLog, shouldRevive } from './deadDoor.ts'
import { repair as repairHook } from './hook.ts'
import { heldSkills, keepFresh, removePlugin, sessionPlugin, statusScriptIn, sweepKits, writeComposer, writeOwnStatusLine, writeUnguarded } from './skills.ts'
import { WorkQueueLookup, askedProviders, keptAt } from './workQueue.ts'
import { answersAt, claimable, configDirOf, freshToken, handedDoors, hostDoors, hostPlace, keptDirOf, keptDoors, keptDoorsRead, keptPlace, lastHanded, keptProblems, legacyKeptDirOf, onStartingHost, removeConfig, sweepKept, writeConfig, withOwnDoor, writeKeptConfig, writeKeptOwner, writeKeptPlace, type DoorsAsked, type HostPlace, type SessionDoor } from './doorConfig.ts'
import { extraFolders, folderFlags, refusedLine, sameFolders } from './folders.ts'
import { AGENT_ID, AGENT_TYPE, FOUND_MOST, isResearch, subagentMeta, type Found, type Told } from './research.ts'
import { CLEAR, context, guard, readTold, unguardedHook, type GuardAnswer, type GuardNeeds, type HookAnswer, type Said, type Started } from './context.ts'
import { ID } from './manifest.ts'
import { ToolCalls } from 'kehikot-agent-kit/run/tool-calls'
import { stepRecorder } from 'kehikot-agent-kit/record/turns'
import { QuestionWakes } from 'kehikot-agent-kit/serve/answer-wake'
import { during, stir } from './stall.ts'
import { tailVerdict, type Verdict } from './blocked.ts'
import { boxOnScreen, type BufferedTerminal } from './promptBox.ts'
import { fenced } from 'kehikot-agent-kit/run/fence'
import { Viewers, type ViewersPort } from 'kehikot-agent-kit/run/viewers'
import { heldNow } from 'kehikot-agent-kit/run/held'
import { Guards, Tokens, type GuardsPort, type TokensPort } from 'kehikot-agent-kit/run/tokens'
import { Restarts, type RestartsPort } from 'kehikot-agent-kit/run/restarts'
export { type Fenced, fenced, sayable } from 'kehikot-agent-kit/run/fence'
import { placeName, placeOf } from 'kehikot-agent-kit/run/place'
export { placeName, readPlace, placeOf } from 'kehikot-agent-kit/run/place'
import { type RecordedPlace, type Refusal, elsewhereOf, sameProject as kitSameProject } from 'kehikot-agent-kit/run/project'
export { type RecordedPlace, type Refusal, movedWord, runHome, type Elsewhere, elsewhereOf } from 'kehikot-agent-kit/run/project'
import { type ActivityRow, ACTIVITY_LABEL, ACTIVITY_DETAIL, clip } from 'kehikot-agent-kit/run/rows'
export { type ActivityRow, needsYou } from 'kehikot-agent-kit/run/rows'
import { type Pty, type Viewer, kill } from 'kehikot-agent-kit/run/pty'
export { type Pty, type Spawn, type Viewer, type Connection, type Held } from 'kehikot-agent-kit/run/pty'

/** What git says of one folder's work (the protocol's `SessionFacts`). */
type WorkFacts = NonNullable<SessionFacts['work']>[number]

/**
 * The sessions that are running, and the socket a page watches one through.
 *
 * ## What is different from Terminal, and it is the point of this file
 *
 * In `kehikko-terminal` a shell lives exactly as long as its socket: the page
 * closes, the socket closes, the pty is killed. That is right for a shell and
 * wrong here. What runs in this pty is an agent that may be twenty minutes
 * into something, and a page reload — which the plumbing does by itself when
 * it finds the page older than its server, and Vite's client does on its own
 * — would end it mid-edit.
 *
 * So a session is owned by THIS PROCESS, not by a socket. A socket is a
 * viewer: it attaches, is sent the screen as it stands, then follows along,
 * and when it goes away nothing else happens. The screen it is sent comes
 * from a second emulator kept here, headless, fed every byte the pty
 * produces — the same arrangement a code editor uses to bring a terminal back
 * after its window reloads. A viewer that returns sees what it would have
 * seen had it never left.
 *
 * A session ends when the program in it exits, when a person ends it from the
 * list, or when this process stops. Never merely because nobody is looking:
 * an agent at work is left to finish.
 *
 * ## There is no limit, and nothing is ever refused for room
 *
 * A place has its session, and going to the place opens it — every time,
 * however many others are running. There used to be a bound here (six), and
 * at it every open was refused and the person was shown a list and asked to
 * end something. Nobody had asked for that, and it locked a person out of
 * their own work: the app does not make a person do its housekeeping. So
 * there is no count anywhere in this file, and no open is refused because of
 * what else is running.
 *
 * What keeps the number of processes down is quiet, and is not a person's
 * business. Two things are ended without anybody choosing, and neither loses
 * anything:
 *
 *  - what was never a session — opened by looking at a place, never typed
 *    into, never recorded — a moment after nobody is looking
 *    (`UNTOUCHED_GRACE`);
 *  - a session nobody is looking at that has been done with its turn for a
 *    long time (`QUIET_REST`). It is a process put away, not a conversation:
 *    a session is resumable by id, and the next visit to its place starts
 *    the program again on the same one, without a question and without a
 *    message.
 *
 * Never one somebody has on screen, never one that is working, and never one
 * that is waiting for an answer.
 *
 * ## Told, not read
 *
 * Whether a session is working, waiting for the person or done with its turn
 * is something the program SAYS (`reports` in program.ts): at each of those
 * moments it runs `tell.sh`, which posts one word to this process over
 * loopback. Nothing here reads a screen to guess at it.
 *
 * What stands behind that word:
 *
 *  - **A secret per run**, minted here when the pty is started and handed to
 *    it in the environment — never on a command line, never in a file. A
 *    report is taken only when it names a running session AND carries that
 *    session's own secret. Everything the program starts inherits the
 *    environment, so the agent in the pty and whatever a project's own hooks
 *    run can read it: the most either can do with it is misstate the state of
 *    the one session they are already inside. It cannot speak for another
 *    session, and it opens no other door — it is not the page's ticket.
 *  - **Only an event's name is heard.** A name this program does not use is
 *    dropped. Nothing a report carries is stored, shown or logged, so a
 *    report cannot put a sentence in front of a person.
 *  - **A report cannot ask for anything.** The most a false one does is move
 *    a dot, send one notice about its own session, or keep its own process
 *    from being put away. Notices are rationed (`NOTICES_AT_ONCE`), so it cannot
 *    fill a panel either.
 *
 * Two things the program does not report are covered from this side, and
 * both are in `program.ts` at length: a person typing into a session that
 * was waiting for them has answered it, and a session called working that
 * has printed nothing for minutes is not (`STALE_WORK`).
 *
 * A program too old to report, or one whose reports never arrive, has no
 * state. Everything else is as it was, including the rule that used to be
 * the only one: put away after a long silence.
 *
 * When this process stops, what stops with it is the pty of each run. A
 * conversation this module starts or resumes runs in Claude Code's own
 * BACKGROUND (`claude --bg`, see "The background" in program.ts), so the pty
 * is only a view of it (`attach`), and the conversation — its agents, its
 * background shells — goes on, to be attached to again by the next start.
 * What was cut off anyway is looked for when a project is first named
 * (`recover`). Only a conversation that could not run there (a folder not yet
 * trusted, a copy without `--bg`) is a child of the pty and stops with it.
 *
 * ## A conversation that is already running somewhere else
 *
 * A session this process started is found in `runs`, and a second viewer is
 * put on it. One it did NOT start — a Claude Code background session, one
 * left open in another terminal or in an editor — is not in `runs`, and
 * `claude --resume` on it would be a second process on the same conversation:
 * Remote Control stays with the first, each appends to the one history, and
 * neither sees the other's turns. So before every resume the program is asked
 * what is running (`active` in program.ts), and it is asked every time: a
 * session can start or stop between two opens, so no answer is kept.
 *
 *  - **Running in the background**: the pty is given `claude attach <handle>`
 *    in place of `--resume`. That is a view of the process that is already
 *    there. No second process holds the conversation, and Remote Control is
 *    where it was. The view is this module's to close; the session is not —
 *    ending the run here, putting it away, or this server stopping hangs up
 *    the view and leaves the session running (measured: the client gone, the
 *    session's own process untouched).
 *  - **Open in a process with a terminal of its own**: it cannot be attached
 *    to (`attach` answers "No job matching …" for one). Nothing is started.
 *    The socket is told who has it, since when and where (`elsewhere`), and
 *    is closed with `CLOSED.elsewhere`; the page puts the choice to the
 *    person in words. Only an opening frame that says `copy` — which only
 *    that press sends — resumes it anyway, and the run remembers what it is a
 *    copy of so that it can be said for as long as it is on screen.
 *  - **Nothing running**: resumed, exactly as before.
 *  - **The program cannot be asked** — a copy from before `agents --json` and
 *    `attach`, or one where the asking failed: resumed as before, and SAID,
 *    on the first line of the terminal and to the page. Not being able to ask
 *    is never treated as having heard "nothing is running".
 *
 * Nothing here stops, signals or takes over a process this module did not
 * start. The other process may be mid-task.
 *
 * ## The fence
 *
 * Unchanged from Terminal, whose `shell.ts` argues it at length: loopback
 * bind, `Origin` and `Host` checked on the upgrade, and the ticket this
 * process printed into its own page carried in the socket's first frame, with
 * nothing started until that frame has been read. It keeps other pages out.
 * It does not keep out a program already running as this user, which could
 * run `claude` itself without asking.
 *
 * What a socket can ask for is narrower than there: not a shell, but this one
 * program, in a folder that exists, on a session id this module minted or the
 * program already holds for that folder — and, once, the vendor's installer
 * when the program is missing. No argument arrives over the wire.
 */

export const TICKET = mintTicket()

/** What the program is told it is running in. */

/** How much of what scrolled past a returning viewer is given back. */

/**
 * How long a session nobody is looking at is left before its process is put
 * away — once it is done.
 *
 * Each running session is an agent holding a few hundred megabytes, and a
 * session keeps running when a person looks elsewhere, so one would
 * accumulate for every place ever worked in. The ones worth keeping are the
 * ones in the middle of something, and which those are is no longer guessed
 * at: the program says (see "Told, not read", and `rest` for the rule). A
 * session that has FINISHED its turn, and has been left alone for this long
 * since, is put away. One that is working, or waiting for an answer, never
 * is.
 *
 * Half an hour, so that a person who stepped away from a place mid-thought
 * comes back to the same process: to the line they had typed and not sent.
 *
 * ## When the program says nothing: silence, as before
 *
 * A copy too old to report, and a session whose reports do not arrive, are
 * judged the way every session used to be — by how long the program has
 * printed nothing:
 *
 *  - Waiting at its prompt, Claude Code prints NOTHING. Measured on 2.1.296:
 *    started in a pty, brought to its prompt, nothing typed, and every byte
 *    it printed in twenty minutes timed. There were 1133 of them, and the
 *    last came eleven seconds after it started.
 *  - Working, it draws a spinner and a running clock for as long as a turn
 *    or a tool lasts: several writes a second (the numbers are at
 *    `STALE_WORK`, below).
 *
 * There the time is counted from the last byte the program printed, the last
 * thing a person typed, or the moment the last person looked away —
 * whichever is latest. It is the weaker rule and it is known to be: a
 * question left on screen is as silent as a prompt, and under this rule is
 * put away with it. That is what being told is for.
 *
 * What is put away is the process. The conversation is the program's record,
 * and the next visit to the place resumes it by id (`open`, below).
 * `KEHIKOT_CLAUDE_QUIET_MS` moves it; it is not a limit anybody can run into.
 */
export const QUIET_REST = Math.max(1_000, Math.trunc(Number(process.env.KEHIKOT_CLAUDE_QUIET_MS) || 30 * 60_000))
/**
 * How often the folders of the sessions this process holds are made new (`keepLive`), and at most how often a
 * session's hooks do it (`freshen`): well inside the three days after which the system's nightly clean of the
 * temporary folder takes a file (`keepFresh`, #174).
 */
const KEEP_FRESH_EVERY = 6 * 60 * 60_000
/** The longest wait between two askings after the asking has failed: it doubles up to this. */
const WATCH_MOST = 60_000
/** How long the asking may go on failing before what it last said is no longer said: a line nothing confirms must end. */
const UNCONFIRMED_AFTER = 10 * 60_000
/** How often the record of a listed conversation that has no title, or nothing said in it yet, is read again. */
const REREAD_EVERY = 30_000
/** The script a session's program runs to report (see "Told, not read"). */
const TELL = join(import.meta.dirname, 'tell.sh')
/** The environment a report is made from. Read by `tell.sh` and by nothing else. */
export { TELL_ENV }

/** A word in single quotes for `/bin/sh`, whatever is in it. Used for one thing: this module's own path. */
export const quoted = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`

/** The line the program is to run for one event. The event is a name out of `program.ts`, never anything heard. */
export const tellLine = (event: string, script: string = TELL): string => `/bin/sh ${quoted(script)} ${event}`

/** How often each session's Kehikot door is checked for having gone dead (`reviveDoors`, #801): a stat of one folder. */
const REVIVE_EVERY = 5_000

/** What Compact and Clear type at the prompt: Claude Code's own commands, exactly as a person types them. */
export { COMMANDS, type Command, TYPING_QUIET_MS } from 'kehikot-agent-kit/run/live'
/** How long after a command's text its Enter is typed: Claude Code's command menu settles on what was typed first (measured on 2.1.310). */
const ENTER_AFTER = 250
/** How long after Kehikot's own Enter the person's keys held meanwhile are handed on: its line is taken first, alone. */
const HELD_AFTER = 100
/** How recently a conversation was used for a message to resume it when it is asleep: older unread messages are never unread (`MESSAGES_UNREAD_MS`). */

/** How long a session resumed for a message, opened here, is given to come to its prompt before what came is typed, and a task's to take its brief. */
const RESUME_READY_MS = 60_000
/** The place of the project itself: no epic, no parts, no kehikko (an Inbox line carries no place for it, `rowPlace`). */
export const NOWHERE: NamedPlace = { epic: null, parts: [], kehikko: null }
/**
 * A sighting of the prompt (`agents --json` saying `idle`) has to be this much later than a line
 * sent to it to count as the program having taken that line: measured on 2.1.310, a process still
 * says `idle` while its `UserPromptSubmit` hooks run, before the turn begins.
 */
const TAKEN_AFTER = 5_000

/**
 * The one sentence this module ever sends a conversation, and only one that a restart cut off
 * (see `recover`): once per interruption, behind the person's setting "Resume conversations cut off
 * by a restart", which is on unless they turned it off. Since protocol 2.110.0 it says why when the
 * host did (`resumeLine(restartOf())`: an update, a restart); this is the one with no reason.
 */
export const RESUME_LINE = resumeLine()
/** The setting's words, as the page draws them. */
export { RESUME_SETTING }
/**
 * How recently a conversation recorded before this module kept a "working" mark must have last
 * grown to be judged by its transcript instead (`midTurn`): the update that brought this release
 * ended the sessions the old one held, and only their records say where they were.
 */
const LEGACY_WINDOW = RESUME_WINDOW_MS
/** How far back a conversation's cut-off tasks are told the first time its transcript is read. */
const FIRST_LOOK = 24 * 60 * 60_000
/** How often the transcripts of the watched projects' conversations are read for cut-off work, at most. */
const CUTOFF_EVERY = 20_000
/** How much of the end of a transcript is read for it. */

/** How much of a blocked job's transcript is read to tell a pending tool from a turn that ended (`blocked.ts`). */
const BLOCKED_TAIL = 256 * 1024
/**
 * How long after an Inbox line's `since` a conversation's going to work is still the program's own
 * answer to what the line is about, and not the person: a task notification starts a turn of its
 * own within moments of being written. Working that begins later than this is the person's.
 */
export const ENGAGED_GRACE = 30_000

/**
 * What a conversation is called — in Claude Code's own lists (`placeName`: the project's folder, each step of
 * its space by name, the kehikko) and on an Inbox line (`saidName`) — is the agent kit's, the same in every
 * agent module (`kehikot-agent-kit/serve/names`). Claude Code's ids are random, so a piece of one is its head.
 */
export { inboxLabel, isPlaceName } from 'kehikot-agent-kit/serve/names'

export function saidName(one: Parameters<typeof kitSaidName>[0]): string {
  return kitSaidName(one, 'head')
}

/**
 * What a conversation is called by its own record, except that the title Kehikot started it with (`given`) stands before
 * its first prompt, which is the brief and begins with who started it, and before a title Claude Code wrote for it. A name
 * the person gave it stands.
 */
export function nameKept(known: Pick<Recorded, 'label' | 'title' | 'firstPrompt'> | undefined, given: string | undefined): string {
  const label = known?.label ?? ''
  return given && (!label || label === known?.title || label === known?.firstPrompt) ? given : label
}

/**
 * Whether a conversation's record holds anything said in it. The name it was started under is not:
 * Claude Code writes that (`--name`) before any prompt.
 */
export const spoken = (one: Pick<Recorded, 'label' | 'title' | 'firstPrompt' | 'lastPrompt'>, projectPath: string): boolean =>
  Boolean(one.firstPrompt || one.lastPrompt || one.title || (one.label && !isPlaceName(one.label, projectPath)))

/**
 * A background job whose process Claude Code put away at its prompt: it stays in `agents --json` for days as `blocked`
 * with no `pid` (2.1.352). Nothing of it runs until it is resumed, so it is asleep, never "running, doing who knows
 * what": the host calls that stalled after half an hour (Jalez/kehikko: eight such runs at once, after a restart).
 */
const restedJob = (listed: Pick<Active, 'state' | 'pid'>): boolean => listed.state === 'needs-you' && listed.pid === null

/**
 * What a listed session is doing, as far as it can be answered: one that waits with no process behind
 * it holds no question any more, so it needs nobody. One whose process is `idle` at its prompt is not
 * working, whatever its `state` says: Claude Code keeps a background job's `working` after a turn that
 * ended saying it waits (with nothing in flight to wake it), and such a job was counted at work for hours,
 * its messages held for a tool call that never came (Jalez/kehikko: UI IMPROVEMENTS, 14 h). Its turn is
 * over, so it is `finished`: a message is typed at its prompt, and it holds no slot.
 */
export const stateOf = (listed: Pick<Active, 'state' | 'pid' | 'status'> | null | undefined): State | null => {
  if (!listed?.state || restedJob(listed)) return null
  if (listed.state === 'working' && listed.status === 'idle') return 'finished'
  return listed.state
}

/**
 * Why a socket was closed, as a number the page can act on. The sentence
 * beside it is for a person; the number is what decides what is drawn.
 */
export { CLOSED }

/* ------------------------------------------------------------------------ *
 * The fence, as pure functions (see kehikko-terminal/shell.ts for the essays)
 * ------------------------------------------------------------------------ */

/** The first frame a page sends, before anything is started. */
export type Opening = Frame<TaskFields<'line'>>

export function opening(raw: unknown, ticket: string = TICKET): Opening | string {
  return parseOpening(raw, ticket, PROGRAM)
}

/* ------------------------------------------------------------------------ *
 * The runs
 * ------------------------------------------------------------------------ */

/** The second emulator: fed what the pty says, asked for the screen when a viewer arrives. */
export interface Screen {
  write(data: string, done?: () => void): void
  resize(cols: number, rows: number): void
  /** The screen and its scrollback, as bytes a fresh emulator can be written. */
  serialize(): string
  /** What Claude Code's input box holds on screen now, whoever typed it (`promptBox.ts`); null when no box is on screen. */
  input?(): string | null
  dispose(): void
}

export interface Run extends SessionRun<State, Told, Found, Active, ActiveStatus> {
  screen: Screen
  startedBy?: 'person' | 'space'
  /**
   * The last action auto mode's permission check refused since the person last sent a prompt
   * (`PermissionDenied`, tell.sh): an Inbox item of its own, the specific ask, until they answer.
   */
  refused: (Refused & { at: number }) | null
  /**
   * What it waits for while it needs the person (`PermissionRequest`, tell.sh): the permission's tool and command, or
   * the question it asks. Null when the program did not say, and once it moves on (`become`).
   */
  waiting?: Waiting | null
  /** Whether its `Stop` hook already sent a stalled turn back once since the last prompt (`remindTurnEnd`). */
  sentBack: boolean
  /** Recorded (`settled`) with nothing said in it yet (`spoken`): no turn either. Read again while it waits. */
  unsaid?: boolean
  /** When `unsaid` was last read. */
  unsaidAt?: number
  /** How many scheduled wake-ups (`session_crons`: `/loop`, a scheduled wake) it said it has at its last turn's end. They bring it back too. */
  crons: number
  /** Started with its first prompt on its command line (`Opening.line`): nothing is typed into it for that. */
  lined?: true
}

/** The id in `<projectPath>/.kehikot/project.json`, read with the protocol's `readProjectFile`, or null. Never throws; never holds the thread. */
export async function projectIdAt(projectPath: string): Promise<string | null> {
  const file = projectFile(projectPath)
  if (!file) return null
  try {
    return readProjectFile(JSON.parse(await readFile(file, 'utf8')))?.id ?? null
  } catch {
    return null
  }
}

/**
 * `projectIdAt`, read synchronously: only for `sameProject`'s last resort — a run whose folder is gone, asked about
 * by a caller that sent no id (a renamed project) — never on the way of an ordinary answer.
 */
function projectIdIn(projectPath: string): string | null {
  const file = projectFile(projectPath)
  if (!file) return null
  try {
    return readProjectFile(JSON.parse(readFileSync(file, 'utf8')))?.id ?? null
  } catch {
    return null
  }
}

/** Whether a run belongs to the project at `root` (the kit's `sameProject`, which says how): the project's id and whether its folder is there, read off this disk. */
export const sameProject = (run: { projectPath: string; projectId: string | null }, root: string, id: string | null = null, idAt: (projectPath: string) => string | null = projectIdIn, there: (path: string) => boolean = existsSync): boolean =>
  kitSameProject(run, root, id, idAt, there)

/**
 * The line put on a terminal's first row when a session was resumed without
 * the program having been asked whether it was already running. Dim, one
 * line, and only ever for a copy that cannot be asked.
 */
export function uncheckedLine(name: string, why: 'too-old' | 'failed'): string {
  const said =
    why === 'too-old'
      ? `This ${name} is too old to say whether a conversation is already running somewhere else (it has no \`agents --json\` or no \`attach\`), so this one was resumed without checking. Update ${name} to have that checked.`
      : `${name} could not be asked whether this conversation is already running somewhere else, so it was resumed without checking.`
  return `\x1b[2m${said}\x1b[0m\r\n`
}

/**
 * Something worth telling a person who is not looking: a session of theirs
 * came to need them, or finished.
 *
 * It is raised here and said by a page, because only a page can speak to a
 * host (the wire is `postMessage`), and it carries no sentence: the page
 * writes one from these fields. What a person wrote — the session's label,
 * the names of the place — is theirs; nothing in it came from a report.
 */
export type { Notice } from 'kehikot-agent-kit/run/live'

/** One session's state, as a feed says it. */
export interface Stated {
  session: string
  state: State | null
  since: number
}

/**
 * One session as the host's activity list says it (protocol 1.5.0, `activity.set`): the
 * server knows every running session's state, label and place, so it is the one that
 * writes the list, and a page only passes it on. The shape is the protocol's `ActivityItem`.
 */
/**
 * The keys this process gave conversations it placed but does not run (`/kehikot-here`, protocol
 * 2.96.0), by key: the project they are in. How `tell_finished` with a `placeToken` (protocol 2.99.0)
 * finds an adopted conversation's record without being told the project. The records are read too.
 */
const { placedKeys, rememberPlaced } = placementCache()

/** A key given to a conversation placed here (here.ts). */
export { rememberPlaced }

/**
 * The COMPLETE list of the sessions whose state is known, most urgent first: needs you,
 * working, then finished by recency. A session with no state said is not in it. More than
 * 64 are cut from the end (the finished, oldest first). The label is clipped here, since
 * the protocol refuses a long one; a place with more than 16 parts leaves them out and
 * keeps the epic and the kehikko.
 */
const { activityRows, currentActivity, recordRows, tellAdopted, tellVouched, tellUnheard } = sessionActivity<Run, Places, CutOff>({
  PLACE_TOKEN, placedKeys, readPlaces, byToken, tokenFor, homeOf,
  module: ID, sameProject, saidName, endOf, placeEntryFor, placeAt, placeSpace,
  decisionRows, decisionPriority, cutOffWords,
  cutOffState: 'done', liveStateOnly: true, useTitleWords: true,
  started: run => run.joined?.startedAt ?? run.startedAt,
  appendRefusal,
})
export { activityRows, recordRows }

function appendRefusal(rows: ActivityRow[], run: Run, place: NonNullable<ActivityRow['place']>, to: { module: string; session: string }) {
  if (!run.refused) return
  const refused = refusalEnd(run.refused, run.cwd || run.projectPath)
  const question = turnQuestion(refused, to)
  rows.push({
    id: `${run.settled ?? run.id}:refused`,
    state: 'attention',
    label: clip(refused.label ?? '', ACTIVITY_LABEL),
    ...(Object.keys(place).length > 0 ? { place: { ...place, ...(place.parts ? { parts: [...place.parts] } : {}) } } : {}),
    since: run.refused.at,
    detail: clip(refused.detail, ACTIVITY_DETAIL),
    event: REFUSED_EVENT,
    /* Its words (protocol 2.55.0), answered in this session (2.120.0): the Inbox notifies and Go to it lands here. */
    ...(question && run.settled ? { question } : {}),
    session: run.settled ?? run.id,
    project: run.projectPath,
  })
}

/**
 * What a finished session's item is (protocol 2.55.0): how its turn ended (`turnEnd`), except that a
 * stall the person had on screen as it happened is no news — they saw it stop — and is the plain
 * finished item. A turn this module did not hear end (a view of a session started elsewhere, a
 * conversation read back after a restart) is the plain finished item too.
 */
export function endOf(run: Pick<Run, 'turnEnd' | 'seen' | 'looking' | 'background' | 'crons'>): TurnEnd {
  const end = run.turnEnd
  const waking = (run.background || 0) + (run.crons || 0)
  const plain: TurnEnd = { state: 'done', event: null, label: null, detail: waking > 0 ? `turn ended; ${waking} background task${waking === 1 ? '' : 's'} still running` : 'turn ended', asks: null }
  if (!end) return plain
  if (end.event === STALLED_EVENT && (run.seen || run.looking.size > 0)) return plain
  return end
}

/** A turn's end that needs the person, as a notice says it: the event's words, then its own. */
export { noticeAsks } from 'kehikot-agent-kit/serve/session-server'

/** The question tool's name: its permission dialog is a question, not a permission. */
const QUESTION_TOOL = 'AskUserQuestion'

/**
 * What a session waits for, from its `PermissionRequest` payload (`tool_name`, `tool_input`): the permission's tool
 * and its command (a few words, the protocol's `refusalOf`), or — for the question tool — its first question. Null when
 * the payload says neither: the item then says it can't tell (the kit's `needsYouDetail`).
 */
export function waitingOf(payload: unknown): Waiting | null {
  if (payload && typeof payload === 'object' && (payload as { tool_name?: unknown }).tool_name === QUESTION_TOOL) {
    const questions = (payload as { tool_input?: { questions?: unknown } }).tool_input?.questions
    const first = Array.isArray(questions) ? (questions[0] as { question?: unknown } | undefined)?.question : undefined
    return typeof first === 'string' && first.trim() ? { question: first } : null
  }
  const asked = refusalOf(payload)
  return asked ? { permission: { tool: asked.tool, command: asked.action || null } } : null
}

/** Whether a conversation has had a turn: heard working or finishing, or recorded by the program with something said in it (the kit's `record/restart`). */
export { hadTurn }

/** Only the sole attached session can represent a place in the Inbox. */
export function placeEntryFor(places: Places, id: string): PlaceEntry | null {
  return onlyEntry(places, id, homeOf, attachedIds)
}

/** The last `most` bytes of a file, as text. Empty for anything that cannot be read. */

/**
 * A background session that belongs to one of a project's places and that no run here is a view
 * of: one the person started with `claude --bg`, or a place's conversation that Claude Code carried
 * on in a background session, in an epic nobody has a Claude view of right now. Its process is not
 * this module's and runs none of its hooks, so what it is doing is what the program says
 * (`agents --json`, its `state`), asked on the same clock as the views (`watch`).
 *
 * Built afresh on every asking from two things and nothing else: what the program says is running,
 * and the project's `places.json` — each place's sessions followed to where the conversation is now
 * (`headOf`). Never written anywhere.
 */
export interface Unviewed {
  /** The session the background process holds. */
  session: string
  /** The project (resolved) whose place holds it. */
  projectPath: string
  /** The place it belongs to: the one whose `current` it is, else the first that lists it. */
  at: NamedPlace
  label: string
  /** When it started, as the program or the record says; null for not known. */
  started: number | null
  state: State | null
  /** Where its process is, as the program's `status` says (`idle` at its prompt, `waiting` on a question on screen); null when it does not say. */
  status?: ActiveStatus | null
  since: number
  /**
   * Whether it has had a turn, as the record says: seen working or finishing (`turned`), or called
   * something by the conversation itself. A job at an empty prompt that its program calls blocked
   * has asked nobody anything (`needsYou`).
   */
  turned: boolean
  /** A person had it on screen while it was waiting, as the record says (`looked`): not news. */
  seen?: boolean
}

/** One page's place, as it said it (see `Runs.show`). */
export type { Showing } from 'kehikot-agent-kit/run/opening'

/** Something following along: every change of state, and — when it asked for them — notices. */
export interface Follower extends LiveFollower<Context> {}

/** A session's context, as it is said to a page: the session, and its context or null for none known. */
export interface Metered extends LiveMetered<Context> {}

/** What the feed's `sessions` event says: the project whose record changed, and — from `/kehikot-here` — where which conversation was connected. */
export type { SessionsChanged } from 'kehikot-agent-kit/run/opening'

/** A subagent's type and description, from the sidecar beside the session's record (research.ts). */
async function defaultSubagentOf(projectPath: string, session: string, agent: string): Promise<{ agentType: string | null; description: string | null } | null> {
  const file = await recordFile(recordedFolder(projectPath, session) ?? projectPath, session)
  return file ? subagentMeta(file, session, agent) : null
}

export interface RunsOptions extends LiveOptions<Program, GuardNeeds['posting']> {
  subagentOf?(projectPath: string, session: string, agent: string): Promise<{ agentType: string | null; description: string | null } | null>
  reviveEvery?: number | null
  doorLogs?: (cwd: string) => string
  answers?: (origin: string) => Promise<boolean>
  runtime?: string
}

/**
 * Every run this process holds. A class so that a test can have one of its
 * own with a stand-in pty; the server has exactly one (see `theRuns`).
 */
type Dispatch = 'submitted' | 'rejected' | 'unknown'

type BackgroundRun = { active: Active; session: string; kept: string; token: string; doors: SessionDoor[]; folders: string[] }

const handoffEvidence = z.object({
  session: z.string(),
  handle: z.string(),
  projectId: z.string().nullable(),
  placeKey: z.string(),
  home: z.string().nullable(),
  cwd: z.string(),
  tokenHash: z.string().regex(/^[0-9a-f]{64}$/),
  folders: z.array(z.string()),
  pid: z.number().nullable(),
  startedAt: z.number().nullable(),
})
type BackgroundHandoff = z.infer<typeof handoffEvidence>
const UNVERIFIED_BACKGROUND = 'Claude may already have started a background copy. Check Manage conversations for the copy.'
const handoffDigest = (text: string) => createHash('sha256').update(text).digest('hex')

export class Runs extends LiveRuns<Active, Run, Places, Follower, Showing, Unviewed> {
  /** The guards the host last handed for each session token (protocol 2.61.0), for its Bash hook. In memory: a restart asks again. */
  private readonly guardsKept = new Map<string, { at: number; guards: PlacedGuard[] }>()
  /** When a session asks for news between its tool calls (#558): after the host knocked for its project, or a minute on. */
  readonly between = betweenTools()
  /** The work queue the host names (workQueue.ts): what a session is told about handing it heavy work, in its own words. */
  readonly workQueue: WorkQueueLookup
  protected readonly program: Program
  /** Opens in flight, by id, so two viewers arriving together get one run and not two. */
  private readonly resolving = new Map<string, Promise<Top | Refusal | null>>()
  private readonly launches = new SessionLaunches<Run>()
  private readonly reservingHandoffs = new Set<string>()
  private readonly starting = new Map<string, Promise<Run | Refusal>>()
  /** The message delivery running for this server, when there is one: the host's knock asks it to look now, at the project it names. */
  delivery: { tick(project?: string, sessions?: readonly string[]): Promise<number>; start?(): void; stop?(): void } | null = null
  /** The project folder of each session last listed for delivery (`deliverySessions`), by key. */
  readonly deliveryProjects = new Map<string, string>()
  /** The next asking about background sessions, while one is due (see `watch`). */
  private watchTimer: ReturnType<typeof setTimeout> | null = null
  /** An asking in flight: never two at once. */
  private watchBusy = false
  /** How many askings in a row have failed: the wait doubles with each, and only the first is logged. */
  private watchFailed = 0
  /** The tokens of those listed only for an answer to their question (`deliverySessions`, `answersQuestion`). */
  readonly answersOnly = new Set<string>()
  /** One wake per question asked, for the asleep conversations listed (the kit's `answer-wake`, Jalez/kehikko#694). In memory. */
  readonly wakes = new QuestionWakes()
  /** The asleep conversations last listed for delivery (`deliverySessions`), by session: where to resume each. */
  private readonly asleep = new Map<string, { projectPath: string; place: NamedPlace; background: boolean }>()
  /** Who has a run on screen, the pages following along, and what a person's keys and looks do (the kit's `Viewers`, over `viewersPort`). */
  protected readonly viewed: Viewers<Run, Places, Follower, Notice, Showing>
  /** Where each token was started, what it was told, and what a host is answered about it (the kit's `run/tokens`). */
  private readonly tokens: Tokens<Run, Places, NamedPlace, Said, WorkFacts>
  /** The guards kept for each token's session (the kit's `Guards`). */
  private readonly guards: Guards<Run, Places, PlacedGuard, GuardAnswer | typeof CLEAR>
  /** What would start differently now, and a restart on a person's press (the kit's `run/restarts`). */
  private readonly restarts: Restarts<Run, Places, SessionDoor, Active>
  /** Where each project's places' sessions were followed to, kept while the record and what is running are unchanged. */
  private readonly heads = new Map<string, { stamp: string; heads: Map<string, string>; said: Set<string>; at: number }>()
  /** Each watched project's look at what was cut off while this module was not running (`recover`), once per project. */
  private readonly recovering = new Map<string, Promise<void>>()
  /** What each transcript was when it was last read for cut-off work: its size and time, by project and session. */
  private readonly cutRead = new Map<string, string>()
  /** When the transcripts were last read for cut-off work (`CUTOFF_EVERY`). */
  private cutAt = Number.NEGATIVE_INFINITY
  /** When the person last typed a prompt in each conversation, as its transcript says (`heardPrompt`), by session. */
  private readonly prompted = new Map<string, number>()
  /** Whether the kept folders of long-gone background conversations were swept since this process started. */
  private swept = false
  /** When each token's folders were last made new (`freshen`). */
  private readonly freshened = new Map<string, number>()
  /**
   * Where each token this process gave out was started — the place a session's hooks speak from
   * (context.ts) before its run exists, and after: a background conversation's is also kept in its
   * kept folder (`writeKeptPlace`), for when this process is another one. The newest few hundred.
   */
  private readonly issued = new Map<string, Started>()
  /** Every session's transcript, read as it grows, for its context (meter.ts). */
  private readonly gauges = new Gauges()
  /** What each session's own status line last said (statusline.sh), by session: the newest few hundred. */
  private readonly statuses = new Map<string, Status>()
  /** The subscription allowance, the newest any session's status line said (usage.ts): the account's, so one for all. In memory only. */
  private heardLimits: Limits | null = null
  /** The sessions a status line report was not believed for, so that it is logged once. */
  private readonly unbelieved = new Set<string>()
  /** What each run's viewers were last told of its context and whether Compact and Clear can be pressed. */
  private readonly metered = new WeakMap<Run, string>()

  constructor(private readonly options: RunsOptions) {
    super(options, { prefix: 'claude', name: 'Claude', quiet: QUIET_REST, saidName, noticeAsks, leavingQuestion: run => { run.waiting = null }, quietJoined: true })
    /* Every conversation is asked of its program in the folder it ran in (the kit's `inFolders`), the project for one with none. */
    this.program = inFolders(options.program ?? PROGRAM, (projectPath, id) => this.folderFor(projectPath, id))
    this.viewed = this.viewers(this.viewersPort())
    this.tokens = new Tokens(this.tokensPort(), { issued: this.issued, placed: placedKeys, unviewed: this.unviewed })
    this.guards = new Guards(this.guardsPort(), this.guardsKept)
    this.restarts = new Restarts(this.restartsPort())
    const reviveEvery = options.reviveEvery === undefined ? (options.every === null ? null : REVIVE_EVERY) : options.reviveEvery
    if (reviveEvery !== null) setInterval(() => this.reviveDoors(), reviveEvery).unref?.()
    this.startTimers(options)
    if (options.every !== null) setInterval(() => this.keepLive(), KEEP_FRESH_EVERY).unref?.()
    this.workQueue = new WorkQueueLookup(options.services ?? (async () => []), options.services ? keptAt(join(configDirOf(options.configBase), 'work-queue.json')) : null, this.now)
    /* What a running session's guard hook says when Kehikot is away follows the work queue now named. */
    this.workQueue.onChange((queue) => {
      const line = unguardedHook(queue)
      for (const run of this.runs.values()) if (run.plugin && !run.ended) void writeUnguarded(run.plugin, line)
    })
  }

  /** Whether an asking about background sessions is due or under way. */
  get watching(): boolean {
    return this.watchTimer !== null || this.watchBusy
  }

  /** The runs that are views of a background session, still open. */
  private views(): Run[] {
    return [...this.runs.values()].filter((run) => run.what === 'session' && !run.ended && run.joined !== null)
  }

  /**
   * Whether there is anything to ask about: a view of a background session, or a project whose
   * places' background sessions are listed — the latter only while a page follows along, since
   * nothing else reads that list.
   */
  private due(): boolean {
    return this.views().length > 0 || (this.projects.size > 0 && this.followers.size > 0)
  }

  /**
   * Watch the background sessions of this project's places from now on (see `Unviewed`): what
   * every epic and part of it has running in the background is listed, whether or not anybody has
   * a view of it here. Asked at once when it is new, and then on the clock.
   */
  know(projectPath: string): void {
    if (this.projects.has(projectPath)) return
    this.projects.add(projectPath)
    if (!this.recovering.has(projectPath)) {
      this.recovering.set(
        projectPath,
        this.recover(projectPath).catch((error: unknown) => this.log(`claude: looking for what a restart cut off in ${projectPath} failed — ${error instanceof Error ? error.message : String(error)}`)),
      )
    }
    this.kick()
  }

  /** The look at what a restart cut off in this project, when one was begun (for a test, and for `start`). */
  recovered(projectPath: string): Promise<void> {
    return this.recovering.get(projectPath) ?? Promise.resolve()
  }

  /**
   * What happened in this project's conversations while this module was not running — asked once,
   * when a page or an open first names the project after this process started.
   *
   * ## A conversation a restart cut off mid-turn
   *
   * A conversation this module runs in the background survives a restart of the module or of
   * Kehikot (see "The background" in program.ts), but not everything does: one opened in the
   * terminal (a folder not yet trusted, a copy of Claude Code without `--bg`), the sessions an
   * older release of this module held when it was updated, and anything the computer restarting
   * took with it. Each conversation's record carries `working` while this module sees it working;
   * one still marked and no longer running was cut off. A record from before that mark is judged by
   * its transcript instead: grown in the last half hour, and its last turn not ended (`midTurn`).
   *
   * Each such conversation, at most once per interruption (the mark is cleared first), and never
   * one a person ended here (ending it clears the mark): woken in the background with one sentence
   * of this module's (`RESUME_LINE`), and one Inbox line says so — unless the person turned off
   * "Resume conversations cut off by a restart" in this project, when it is left for them.
   *
   * ## Background work that did not finish
   *
   * Then every conversation's transcript is read for background tasks that were cut off or failed
   * (`readCutOffs`), so what happened while this module was down is told too.
   */
  /** The conversations this process has begun to wake after a restart: each once. */
  private readonly wakingNow = new Set<string>()

  async recover(projectPath: string): Promise<void> {
    if (!this.swept) {
      this.swept = true
      const swept = sweepKept(this.options.configBase)
      if (swept) this.log(`claude: removed ${swept} kept folder${swept === 1 ? '' : 's'} of background conversations nothing has written to in two weeks`)
    }
    /* Every background conversation's kept doors back on the host that started this module (protocol 2.95.0). */
    const repaired = await this.repairKept(projectPath).catch(() => 0)
    if (repaired) this.changed()
    const read = readPlaces(projectPath)
    if (!read.ok) return
    /* The ones that may have been cut off first, from the record and their transcripts; the program
       is asked what is running only when there is one. */
    const candidates: [string, PlaceEntry][] = []
    for (const [id, entry] of Object.entries(read.value.sessions)) {
      if (entry.ignored || this.find(id)) continue
      /* Run in the background, its process is Claude Code's and not this module's: a restart of this
         module ended only a view of it, never the conversation. Never cut off; a mark an older
         release kept for one is let go. */
      if (entry.background) {
        if (entry.working) markSession(projectPath, id, (one) => (one.working ? (delete one.working, true) : false))
        continue
      }
      const at = placeEntryFor(read.value, id)
      /* Whether it is still running is asked of the program below, once, for every candidate. */
      if (at && cutOffByRestart({ running: false, background: entry.background, marked: Boolean(entry.working), legacy: entry.working ? null : await this.legacyOf(projectPath, id, entry) })) candidates.push([id, at])
    }
    const file = candidates.length ? (await this.program.find()).file : null
    const running = file ? await this.running(file) : ({ known: false, why: 'failed' } as const)
    if (file && running.known) {
      const able = await this.program.supports(file)
      const settings = readSettings(projectPath)
      const live = new Set(running.active.map((one) => one.session))
      for (const [id, at] of candidates) {
        if (live.has(id) || this.find(id) || this.wakingNow.has(id)) continue
        /* Two checks of one start can overlap (the project known, and asked again): one wake each. */
        this.wakingNow.add(id)
        /* Once per interruption: the mark goes before anything else is tried. */
        markSession(projectPath, id, (one) => {
          if (!one.working) return false
          delete one.working
          return true
        })
        if (!settings.resumeCutOff) {
          this.log(`claude: ${id} was working when it was cut off by a restart; not resumed — "${RESUME_SETTING}" is off in ${projectPath}`)
          continue
        }
        if (!able.backgrounds || !this.program.background) {
          this.log(`claude: ${id} was working when it was cut off by a restart; this ${this.program.name} cannot run it in the background, so it is left for the person to open`)
          continue
        }
        const woke = await this.launch(file, able, projectPath, await projectIdAt(projectPath), id, placeOf(at), resumeLine(restartOf()))
        if (!woke.ok) {
          this.log(`claude: ${id} was working when it was cut off by a restart, and could not be woken — ${woke.why}`)
          continue
        }
        this.log(`claude: ${id} was working when it was cut off by a restart — woken in the background${woke.session !== id ? ` as ${woke.session}` : ''} and told so`)
        markSession(projectPath, woke.session, (one) => {
          one.resumed = { at: new Date(this.now()).toISOString() }
          return true
        })
      }
    }
    await this.readCutOffs(projectPath, true)
  }

  /**
   * Whether a conversation recorded before this module kept a `working` mark was cut off mid-turn:
   * never read by this release (no `cutOff`), never run in the background, its transcript grown in
   * the last half hour, and its last turn not ended.
   */
  private async legacyOf(projectPath: string, id: string, entry: SessionEntry): Promise<{ grewAgoMs: number; midTurn: boolean } | null> {
    if (entry.cutOff || entry.background || entry.resumed) return null
    const file = await recordFile(this.folderFor(projectPath, id) ?? projectPath, id)
    if (!file) return null
    let grewAgoMs: number
    try {
      grewAgoMs = this.now() - (await stat(file)).mtimeMs
    } catch {
      return null
    }
    /* Not read at all when it is older than the window: the rule would say no anyway. */
    if (grewAgoMs > LEGACY_WINDOW) return null
    return { grewAgoMs, midTurn: midTurn(await tailOfFile(file, CUTOFF_TAIL)) }
  }

  /**
   * Read the transcripts of this project's conversations for background tasks that were cut off
   * (cutoff.ts), and keep what is found in the record (`cutOff`): each task once, read up to
   * the last one told; told until the person moves the conversation on. A transcript is read again
   * only when it has grown, and only what is newer than the last one told — the first time, the
   * last day of it. Not more often than `CUTOFF_EVERY` unless `now`.
   */
  async readCutOffs(projectPath: string, now = false): Promise<void> {
    if (!now && this.now() - this.cutAt < CUTOFF_EVERY) return
    if (!now) this.cutAt = this.now()
    const read = readPlaces(projectPath)
    if (!read.ok) return
    const edits = new Map<string, (entry: SessionEntry) => boolean>()
    for (const [id, entry] of Object.entries(read.value.sessions)) {
      if (entry.exhausted && entry.exhausted.reset > this.now()) {
        this.reportLimit(id, projectPath, entry.exhausted.since, entry.exhausted.reset)
      }
      /* A conversation the program no longer has is asking nobody anything. */
      if (entry.decision && !(await this.program.settled(projectPath, id, 0))) this.gone.add(`${projectPath}\0${id}`)
      else this.gone.delete(`${projectPath}\0${id}`)
      if (entry.ignored || !placeEntryFor(read.value, id)) continue
      const file = await recordFile(this.folderFor(projectPath, id) ?? projectPath, id)
      if (!file) continue
      let stamp = ''
      let grown = 0
      try {
        const said = await stat(file)
        stamp = `${said.size}@${said.mtimeMs}`
        grown = said.mtimeMs
      } catch {
        continue
      }
      const key = `${projectPath}\0${id}`
      const since = entry.cutOff?.through ?? this.now() - FIRST_LOOK
      const owed = entry.cutOff?.open ?? []
      /* A "resumed after a restart" line still up: it goes once the person is in the conversation. */
      const resumedAt = entry.resumed && !entry.resumed.told ? Date.parse(entry.resumed.at) : Number.NaN
      const pending = owed.length > 0 || Number.isFinite(resumedAt) || entry.decision !== undefined
      const changed = this.cutRead.get(key) !== stamp
      /* Nothing new in the record and nothing up: nothing to read or to judge. */
      if (!changed && !pending) continue
      let fresh: CutOff[] = []
      if (changed) {
        this.cutRead.set(key, stamp)
        if (!(entry.cutOff && grown <= since && !pending)) {
          const tail = await tailOfFile(file, CUTOFF_TAIL)
          fresh = cutOffs(tail).filter((one) => one.at > since)
          this.heardPrompt(id, lastPrompt(tail))
          this.learnTitle(id, tailOf(tail).title)
        }
      }
      const open: CutOff[] = [...owed, ...fresh].slice(-8)
      const latest = open.reduce((most, one) => Math.max(most, one.at), 0)
      const dealt = open.length > 0 && this.engagedAfter(projectPath, id, latest, true)
      const told = Number.isFinite(resumedAt) && this.engagedAfter(projectPath, id, resumedAt, false)
      const next = { through: fresh.reduce((most, one) => Math.max(most, one.at), since), open: dealt ? [] : open }
      const same = JSON.stringify(next) === JSON.stringify(entry.cutOff ?? null)
      if (same && !told) continue
      if (fresh.length) this.log(`claude: ${id} — ${fresh.map((one) => one.summary).join('; ')}`)
      if (dealt) this.log(`claude: ${id} moved on since its background work was cut off; its Inbox line goes`)
      if (told) this.log(`claude: ${id} was taken up by the person since it was resumed; its Inbox line goes`)
      edits.set(id, (one) => {
        let edited = false
        if (!same) {
          one.cutOff = next
          edited = true
        }
        if (told && one.resumed && !one.resumed.told) {
          one.resumed.told = true
          edited = true
        }
        return edited
      })
    }
    const written = markSessions(projectPath, edits)
    if (!written.ok) this.log(`claude: ${written.error}`)
    this.recount(projectPath)
  }

  /** The newest prompt the person typed in a conversation, as its transcript says (`lastPrompt`): kept, the newest few thousand. */
  private heardPrompt(id: string, at: number): void {
    if (!Number.isFinite(at) || at <= (this.prompted.get(id) ?? Number.NEGATIVE_INFINITY)) return
    this.prompted.delete(id)
    this.prompted.set(id, at)
    if (this.prompted.size > 4096) this.prompted.delete(this.prompted.keys().next().value!)
  }

  /**
   * Whether the person has been in a conversation since `since`: a prompt in its transcript after it
   * (`prompted`), whichever process the conversation runs in; typing into a terminal of this module
   * that holds it or is a view of it; and, when `working` counts, it going to work later than
   * `ENGAGED_GRACE` after — as a view, the background sweep or the record says. What ends an Inbox
   * line about the conversation that it was there to ask the person to look at. `sent`: only what
   * they sent counts, as the program's record says; what they send in a terminal here is heard by `type`.
   */
  engagedAfter(projectPath: string, id: string, since: number, working: boolean, sent = false): boolean {
    if ((this.prompted.get(id) ?? Number.NEGATIVE_INFINITY) > since) return true
    if (sent) return false
    for (const run of this.runs.values()) {
      if (run.what !== 'session') continue
      if (run.settled !== id && run.id !== id && run.joined?.session !== id) continue
      if (run.typedAt > since) return true
      if (working && run.state === 'working' && run.stateSince > since + ENGAGED_GRACE) return true
    }
    if (!working) return false
    const unviewed = this.unviewed.get(id)
    if (unviewed?.state === 'working' && unviewed.since > since + ENGAGED_GRACE) return true
    const stated = this.stated.get(id) ?? (() => {
      const read = readPlaces(projectPath)
      return read.ok ? read.value.sessions[id]?.stated : undefined
    })()
    return stated?.state === 'working' && stated.since > since + ENGAGED_GRACE
  }

  /** The conversations with a kept question that the program no longer has (`readCutOffs`). */
  private readonly gone = new Set<string>()

  /** The Inbox lines of a project's record, read again; said where they changed. */
  private recount(projectPath: string): void {
    const read = readPlaces(projectPath)
    if (read.ok) for (const [id, entry] of Object.entries(read.value.sessions)) this.give(id, entry.title)
    this.extras.set(projectPath, read.ok ? recordRows(read.value, projectPath, this.now(), this.ownTitles, this.branches, id => this.activeState(id), this.gone).filter((row) => row.event !== DECISION_EVENT || !this.gone.has(`${projectPath}\0${row.session}`)) : [])
    this.changed()
  }

  /**
   * Start or wake a conversation in the BACKGROUND (`claude --bg`), with its doors and its plugin in
   * its kept folder (`keptDirOf`): a new one (`settled` null), or a recorded one. One this module ran
   * in the background before is woken with no flag (its saved options are these files, rewritten
   * now); any other is given them, and Claude Code keeps them from then on. `line` is
   * `RESUME_LINE`, or nothing. A conversation carried on as a copy is followed in the record.
   */
  private async launch(
    file: string,
    able: Able,
    projectPath: string,
    projectId: string | null,
    settled: string | null,
    place: NamedPlace,
    line?: string,
    prepare = false,
    where: { cwd: string; env: Readonly<Record<string, string>> } = { cwd: projectPath, env: {} },
    permits: readonly string[] = [],
    reservedToken?: string,
  ): Promise<({ ok: true } & BackgroundRun) | { ok: false; why: string; unsure?: true; handoffFailed?: true }> {
    const handoffFile = settled ? this.backgroundHandoffFile(projectPath, settled) : null
    if (handoffFile && this.readBackgroundHandoff(handoffFile)) {
      return { ok: false, why: UNVERIFIED_BACKGROUND, handoffFailed: true }
    }
    const program = this.program
    if (!program.background || !program.backgroundArgs) return { ok: false, why: `this ${program.name} cannot run a session in the background` }
    const read = settled ? readPlaces(projectPath) : null
    const entry = settled && read?.ok && Object.hasOwn(read.value.sessions, settled) ? read.value.sessions[settled] : undefined
    /* The project's other folders now (folders.ts). A session whose saved options hold other ones is carried on with these: a flag given is what changes them. */
    const folders = extraFolders(readSettings(projectPath).folders, projectPath)
    const token = (settled ? tokenFor(projectPath, settled, freshToken) : reservedToken) ?? freshToken()
    /* A conversation started before 2.95.0 was kept in a folder named by its token alone, which its saved options name: claimed for this host when it is this host's (`claimLegacy`). */
    await this.claimLegacy(token, projectPath)
    const kept = keptDirOf(token, this.options.configBase, this.host())
    const legacy = legacyKeptDirOf(token, this.options.configBase)
    /* Woken with no flag only when its saved options name the folder written now; otherwise it is given this one, and carried on as a copy. */
    /* One that only reads (protocol 2.126.0) is never woken with no flag: it is given its read-only flags every time.
       Nor is one started for a space while the person's mode for those is passed (`permits`): it is given that mode every time. */
    const saved = !prepare && permits.length === 0 && Boolean(entry?.background) && sameFolders(entry?.folders ?? [], folders) && (legacy === null || legacy === kept)
    this.moved.delete(token)
    this.issue(token, { projectPath, projectId, place }, kept)
    let doors: SessionDoor[] = []
    let config: string | null = null
    let kehikkoSkills: KehikkoSkill[] | null = null
    if (able.configures) {
      const kehikko = place.kehikko && 'key' in place.kehikko ? place.kehikko.key : null
      const started = await this.startPlace({ projectPath, projectId, token, kehikko })
      const got = started.doors
      kehikkoSkills = started.kehikkoSkills
      if (got?.length) {
        try {
          config = await writeKeptConfig(got, kept)
          doors = got
        } catch (error) {
          this.log(`claude: the session's doors could not be written — ${error instanceof Error ? error.message : String(error)}`)
        }
      } else {
        this.log('claude: no host gave this session its doors; it starts with the agent’s own configuration')
      }
    }
    const plugin = able.plugins ? await sessionPlugin(doors, { base: this.options.configBase, fetch: this.options.fetch, log: this.log, into: join(kept, 'plugin'), token, kehikkoSkills, unguarded: unguardedHook(await this.workQueue.fresh()) }) : null
    /* Its doors file and where it was started, beside the plugin, new as well: a wake reads them (#174). */
    await keepFresh(kept)
    const name = able.names ? placeName(projectPath, place) : ''
    /* Its status line, which says its context here (statusline.sh). Written into the plugin at every start and wake, so a woken one runs the person's line as their settings say it now. */
    const status = plugin && able.tells ? await this.statusLineFor(projectPath, plugin) : null
    const args = [
      ...program.backgroundArgs(settled, name || undefined, saved, line),
      ...(prepare && program.readOnly ? program.readOnly() : []),
      ...permits,
      /* Saved options are the session's own: a flag here would carry it on as a copy. Last: `--mcp-config` takes every word after it. */
      ...(saved ? [] : [...(status && program.settingsArgs ? program.settingsArgs(status) : []), ...folderFlags(folders), ...modelFlags(readSettings(projectPath).model), ...(plugin ? ['--plugin-dir', plugin] : []), ...(config ? ['--mcp-config', config] : [])]),
    ]
    /* In the folder it runs in (a task's worktree, `serve/folder`), with git kept in it. */
    const home = settled && read?.ok ? homeOf(read.value, settled) : null
    if (handoffFile) {
      // Save the source token and the intent before Claude can start a separate process.
      const saved = changeAttachment(projectPath, () => {}, true)
      if (!saved.ok) return { ok: false, why: saved.error, handoffFailed: true }
      if (!await this.reserveBackgroundHandoff(handoffFile)) {
        return { ok: false, why: UNVERIFIED_BACKGROUND, handoffFailed: true }
      }
    }
    const woke = await program.background(file, args, where.cwd, { ...program.environment(), ...where.env })
    if (!woke.ok) {
      if (handoffFile && (woke.unsure || !await this.keepBackgroundHandoff(handoffFile, null))) {
        this.log(`claude: background resume of ${settled} was not confirmed — ${woke.why}`)
        return { ok: false, why: UNVERIFIED_BACKGROUND, handoffFailed: true }
      }
      return woke
    }
    const { active, handle } = woke
    const session = active.session
    if (settled && handoffFile && session !== settled) {
      if (active.kind !== 'background' || active.handle !== handle || active.cwd !== where.cwd) {
        return { ok: false, why: UNVERIFIED_BACKGROUND, handoffFailed: true }
      }
      const pending = { session, handle, projectId, placeKey: placeKey(place), home, cwd: where.cwd, tokenHash: handoffDigest(token), folders,
        pid: active.pid, startedAt: active.startedAt }
      if (!await this.keepBackgroundHandoff(handoffFile, pending)) {
        return { ok: false, why: 'Could not save the background handoff.', handoffFailed: true }
      }
      const moved = this.followBackground(projectPath, settled, pending)
      if (!moved.ok) return { ok: false, why: moved.error, handoffFailed: true }
      this.log(`claude: ${settled} was carried on in the background as ${session} — the record follows it`)
    }
    this.markBackground(projectPath, session, folders)
    if (handoffFile && !await this.keepBackgroundHandoff(handoffFile, null)) {
      return { ok: false, why: 'Could not clear the background handoff.', handoffFailed: true }
    }
    return { ok: true, active, session, kept, token, doors, folders }
  }

  private backgroundHandoffFile(project: string, source: string): string {
    const key = handoffDigest(JSON.stringify([this.host(), project, source]))
    return join(configDirOf(this.options.configBase), 'handoffs', `${key}.json`)
  }

  private readBackgroundHandoff(file: string): BackgroundHandoff | 'awaiting' | null {
    try {
      const text = readFileSync(file, 'utf8')
      if (!text) return null
      const parsed = handoffEvidence.safeParse(JSON.parse(text))
      return parsed.success ? parsed.data : 'awaiting'
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : 'awaiting'
    }
  }

  private async reserveBackgroundHandoff(file: string): Promise<boolean> {
    if (this.reservingHandoffs.has(file) || this.readBackgroundHandoff(file)) return false
    this.reservingHandoffs.add(file)
    try {
      return await this.keepBackgroundHandoff(file, 'awaiting')
    } finally {
      this.reservingHandoffs.delete(file)
    }
  }

  private async keepBackgroundHandoff(file: string, handoff: BackgroundHandoff | 'awaiting' | null): Promise<boolean> {
    try {
      await writeKept(file, handoff === null ? '' : JSON.stringify(handoff))
      return true
    } catch (error) {
      this.log(`claude: the background handoff could not be written — ${error instanceof Error ? error.message : String(error)}`)
      return false
    }
  }

  private async reconcileBackground(
    file: string, projectPath: string, projectId: string | null, place: string, source: string, pending: BackgroundHandoff,
  ): Promise<BackgroundRun | Refusal> {
    const refused = () => ({ code: CLOSED.refused, why: UNVERIFIED_BACKGROUND })
    if (projectId !== pending.projectId || place !== pending.placeKey || !pending.home) return refused()
    const folder = resumeFolder(projectPath, pending.cwd === projectPath ? null : pending.cwd, checkFolder(projectPath))
    if (!folder.ok || folder.cwd !== pending.cwd) return refused()
    const running = await this.running(file)
    if (!running.known) return refused()
    const matches = running.active.filter(job => job.session === pending.session || job.handle === pending.handle)
    const active = matches[0]
    if (active) {
      if (matches.length !== 1 || active.kind !== 'background' || active.session !== pending.session ||
          active.handle !== pending.handle || active.cwd !== pending.cwd ||
          (pending.startedAt !== null && active.startedAt !== pending.startedAt) ||
          (pending.pid !== null && active.pid !== pending.pid)) return refused()
    } else {
      // A missing job alone cannot tell us where the conversation went.
      const records = await this.program.sessions(projectPath, [source, pending.session])
      const previous = records.find(record => record.id === source)
      if (!previous?.next?.includes(pending.session) || !records.some(record => record.id === pending.session)) return refused()
      const current = await this.running(file)
      if (!current.known || current.active.some(job => job.session === source ||
          job.session === pending.session || job.handle === pending.handle)) return refused()
    }

    const moved = this.followBackground(projectPath, source, pending)
    if (!moved.ok) return { code: CLOSED.refused, why: moved.error }
    this.markBackground(projectPath, pending.session, pending.folders)
    if (!await this.keepBackgroundHandoff(this.backgroundHandoffFile(projectPath, source), null)) {
      return { code: CLOSED.refused, why: 'Could not clear the background handoff.' }
    }
    if (!active) return { code: CLOSED.refused, why: 'Claude’s background copy ended. Open the continued conversation to resume it.' }
    const token = moved.value.sessions[pending.session]?.token
    if (!token || handoffDigest(token) !== pending.tokenHash) return refused()
    const kept = keptDirOf(token, this.options.configBase, this.host())
    return { active, session: pending.session, token, folders: pending.folders, kept, doors: keptDoors(kept) }
  }

  private followBackground(projectPath: string, source: string, pending: BackgroundHandoff) {
    const accepts = (places: Places) => {
      const entry = places.sessions[source]
      const destination = places.sessions[pending.session]
      return homeOf(places, source) === pending.home &&
        (!pending.home || (places.places[pending.home]?.sessions.includes(source) &&
          entry?.token && handoffDigest(entry.token) === pending.tokenHash &&
          (entry.folder ?? projectPath) === pending.cwd && !isDetached(places, source))) &&
        !homeOf(places, pending.session) && !listedAt(places, pending.session).length && !destination?.token && !destination?.detached &&
        !destination?.ignored && !destination?.cleared && !this.find(pending.session)
    }
    const read = readPlaces(projectPath)
    if (!read.ok) return read
    if (!accepts(read.value)) return { ok: false as const, error: new AttachmentConflict().message }
    return pending.home === null
      ? follow(projectPath, source, pending.session)
      : follow(projectPath, source, pending.session, { expectedHome: pending.home })
  }

  /**
   * The settings that give a session started here its status line (`statusline.sh` in its
   * plugin), with the person's own command written beside it for the script to run first, or —
   * with none of theirs and "Status line in sessions" on — this module's runtime, for the script
   * to print the module's own line (`statusline-line.mjs`). Null, and the session is started
   * without, when theirs is one that cannot be run that way, when they have none and the setting is
   * off, or when the plugin could not be written (their line would be lost). Both files are written
   * either way, so a woken session whose saved settings already hold the script follows the setting
   * as it is now.
   */
  private async statusLineFor(projectPath: string, plugin: string): Promise<Record<string, unknown> | null> {
    const compose = readSettings(projectPath).statusLine
    const made = this.program.statusLine?.(projectPath, statusScriptIn(plugin), undefined, compose) ?? null
    const composing = made !== null && made.own === null
    if (!(await writeComposer(plugin, composing ? (this.options.runtime ?? process.execPath) : null))) {
      this.log('claude: the session’s own status line could not be written; it starts without one, and its context is read from its transcript')
      return null
    }
    if (!made) {
      await writeOwnStatusLine(plugin, null)
      return null
    }
    if (!(await writeOwnStatusLine(plugin, made.own))) {
      this.log('claude: the session’s status line could not be written; it starts with the person’s own, and its context is read from its transcript')
      return null
    }
    return made.settings
  }

  /** Record that a conversation runs in the background with this module's saved options. Nothing for one the record does not hold yet. */
  private markBackground(projectPath: string, id: string, folders?: readonly string[]): void {
    const written = markSession(projectPath, id, (entry) => {
      const refold = folders !== undefined && !sameFolders(entry.folders ?? [], folders)
      if (entry.background && !refold) return false
      entry.background = true
      if (refold && folders.length) entry.folders = [...folders]
      else if (refold) delete entry.folders
      return true
    })
    if (!written.ok) this.log(`claude: ${written.error}`)
  }

  /**
   * Keep the record's `working` mark with what a conversation is doing: set when it starts working,
   * gone when its turn ends or it stops for the person. Nothing is said of "no state": that is also
   * what a conversation cut off looks like, and the mark is what tells that apart (`recover`).
   */
  protected markWorking(projectPath: string, id: string | null, state: State | null, held = true, waking = 0): void {
    if (!id || state === null) return
    /* Only a conversation whose process this module holds can be cut off by this module stopping:
       one it is a view of, or one nobody here views, runs on in its own process. Marked while it
       works, and while its turn ended waiting on its own background work, which runs in that same
       process (protocol 2.110.0, `keepsCutOffMark`). */
    const working = keepsCutOffMark({ held, working: state === 'working', waking: state === 'finished' ? waking : 0 })
    /* A question seen is not news until it is asked again: moving on clears the mark (`saw`). */
    const moved = state !== 'needs-you'
    const written = markSession(projectPath, id, (entry) => {
      let looked = moved && entry.looked !== undefined
      if (looked) delete entry.looked
      /* Working or finishing is a turn: kept, so that a background job is known to have had one (`Unviewed`). */
      if (moved && !entry.turned) {
        entry.turned = true
        looked = true
      }
      if (working) {
        if (entry.working) return looked
        entry.working = new Date(this.now()).toISOString()
        return true
      }
      if (!entry.working) return looked
      delete entry.working
      return true
    })
    if (!written.ok) this.log(`claude: ${written.error}`)
  }

  /** The person has the conversation on screen: its "resumed after a restart" line has been seen, and goes. */
  private toldResumed(run: Run): void {
    const id = run.settled
    if (!id || run.looking.size === 0) return
    if (!(this.extras.get(run.projectPath) ?? []).some((row) => row.id === `resumed:${id}`)) return
    markSession(run.projectPath, id, (entry) => {
      if (!entry.resumed || entry.resumed.told) return false
      entry.resumed.told = true
      return true
    })
    this.recount(run.projectPath)
  }

  /** Ask now, if something is to be asked about and the clock runs, and then keep the clock. */
  private kick(): void {
    if (this.watchEvery === null || this.watchBusy || !this.due()) return
    if (this.watchTimer) clearTimeout(this.watchTimer)
    this.watchTimer = null
    void this.watch().finally(() => this.keepWatching())
  }

  /** Have the next asking due, if there is a view to ask about and none is due or under way. */
  private keepWatching(): void {
    if (this.watchEvery === null || this.watchTimer || this.watchBusy || !this.due()) return
    const wait = this.watchFailed === 0 ? this.watchEvery : Math.min(WATCH_MOST, this.watchEvery * 2 ** Math.min(this.watchFailed, 10))
    this.watchTimer = setTimeout(() => {
      this.watchTimer = null
      void this.watch().finally(() => this.keepWatching())
    }, wait)
    this.watchTimer.unref?.()
  }

  /**
   * Ask the program what each background session this module has a view of is
   * doing (`agents --json`, its `state`), and make that the run's state — so
   * that it is said, listed and noticed exactly as a session that reports is.
   *
   * A view runs `claude attach`, which runs no hooks of this module's: the
   * process that holds the session was started elsewhere. So its state is
   * asked, on a clock, for as long as there is a view open, and the clock
   * stops with the last one. One asking at a time. A failed asking changes
   * nothing, waits longer before the next, and is logged once until one works.
   * A session the program no longer lists has no state that still holds.
   */
  async watch(): Promise<void> {
    if (this.watchBusy || (this.views().length === 0 && this.projects.size === 0)) return
    this.watchBusy = true
    try {
      /* When it was asked, not when it answered: a line sent while the asking was under way is not taken by what it says. */
      const asked = this.now()
      const running = await this.running()
      if (!running.known) {
        if (this.watchFailed === 0) this.log(`claude: could not ask what the background sessions are doing (${running.why === 'too-old' ? 'this copy has no `agents --json`' : 'the asking failed'}) — asking less often until it works`)
        this.watchFailed += 1
        this.failedSince ??= asked
        if (this.now() - this.failedSince >= UNCONFIRMED_AFTER) this.unconfirmed()
        return
      }
      this.failedSince = null
      if (this.watchFailed > 0) this.log('claude: asking what the background sessions are doing works again')
      this.watchFailed = 0
      for (const run of this.views()) {
        /* By its handle as well: after /clear the background session is the same job on a new conversation. */
        const handle = run.joined!.handle
        const listed = running.active.find((one) => one.kind === 'background' && (one.session === run.joined!.session || (handle !== null && one.handle === handle)))
        if (listed && listed.session !== run.joined!.session) await this.movedOn(run, listed, running)
        if (run.ended) continue
        this.placed(run, listed ?? null, asked)
        const state = await this.blockedState(run.projectPath, run.joined!.session, listed)
        /* Nothing was said in it when its record was last read: something may have been since. */
        if (state === 'needs-you' && run.unsaid && !run.turned && this.now() - (run.unsaidAt ?? 0) >= REREAD_EVERY) await this.settle(run)
        this.become(run, state)
      }
      /* Where each session this module runs in a terminal of its own is: by its process. */
      for (const run of this.runs.values()) {
        if (run.what !== 'session' || run.ended || run.joined) continue
        const listed = running.active.find((one) => one.pid !== null && one.pid === run.pty.pid)
        if (listed) this.placed(run, listed, asked)
      }
      await this.see(running)
      /* Every watched project on the same clock: each one asked on its own would be held back by the one before it. */
      if (this.projects.size > 0 && this.now() - this.cutAt >= CUTOFF_EVERY) {
        this.cutAt = this.now()
        for (const projectPath of this.projects) await this.readCutOffs(projectPath, true).catch(() => {})
      }
    } finally {
      this.watchBusy = false
    }
  }

  /** Since when the asking has failed; null while it works. */
  private failedSince: number | null = null

  /** Nothing has confirmed what the background sessions are doing for `UNCONFIRMED_AFTER`: it is not said any more. */
  private unconfirmed(): void {
    const gone = [...this.unviewed.values()]
    this.unviewed.clear()
    for (const one of gone) this.announce({ session: one.session, state: null, since: this.now() })
    for (const run of this.views()) this.become(run, null)
    if (gone.length) this.changed()
  }

  /**
   * The background sessions of every watched project's places that no run here is a view of, from
   * what the program says is running and each project's `places.json` — and nothing else. A place's
   * session is followed to where its conversation is now (`headOf`), since Claude Code carries a
   * conversation on under a new id. A session listed under several places is said once, under the
   * place whose `current` it is, else the first place that lists it. A change of state is said to
   * every follower, and a turn that ended or stopped for the person is noticed as a view's is; one
   * first seen in a state is listed and not noticed, since when it got there is not known.
   */
  private async see(running: Extract<Running, { known: true }>): Promise<void> {
    const background = new Map(running.active.filter((one) => one.kind === 'background' && !restedJob(one)).map((one) => [one.session, one]))
    const mine = new Set<string>()
    for (const run of this.runs.values()) {
      if (run.what !== 'session' || run.ended) continue
      mine.add(run.id)
      if (run.settled) mine.add(run.settled)
      if (run.joined) mine.add(run.joined.session)
    }
    const next = new Map<string, Unviewed>()
    if (background.size > 0) {
      for (const projectPath of this.projects) {
        const read = readPlaces(projectPath)
        if (!read.ok) continue
        const places = read.value
        const entries = Object.entries(places.places).sort(([a], [b]) => a.localeCompare(b))
        if (entries.length === 0) continue
        const { heads, said } = await this.headsOf(projectPath, places, running, (id) => background.has(id) && !mine.has(id))
        /* The place whose current session it is first, then every other place that lists it. */
        const claims: [PlaceEntry, string][] = [
          ...entries.flatMap(([, entry]) => (entry.current ? [[entry, entry.current] as [PlaceEntry, string]] : [])),
          ...entries.flatMap(([, entry]) => entry.sessions.map((id) => [entry, id] as [PlaceEntry, string])),
        ]
        for (const [entry, id] of claims) {
          const head = heads.get(id) ?? id
          const listed = background.get(head)
          if (!listed || mine.has(head) || next.has(head)) continue
          const was = this.unviewed.get(head)
          const state = await this.blockedState(projectPath, head, listed)
          const entered = places.sessions[head] ?? places.sessions[id]
          const name = places.sessions[head]?.label ?? ''
          this.give(head, entered?.title)
          next.set(head, {
            session: head,
            projectPath,
            at: placeOf(entry),
            label: listed.name || places.sessions[head]?.label || places.sessions[id]?.label || '',
            state,
            status: listed.status ?? null,
            since: state === null ? (was && was.state === null ? was.since : this.now()) : this.entered(projectPath, head, state),
            started: listed.startedAt ?? (entered ? Date.parse(entered.added) : null),
            /* The name this module started it under is nobody's word: it stands in the record before any prompt. */
            turned: said.has(head) || Boolean(places.sessions[head]?.turned) || (name !== '' && !isPlaceName(name, projectPath)),
            ...(state === 'needs-you' && places.sessions[head]?.looked ? { seen: true } : {}),
          })
        }
      }
    }
    const before = new Map(this.unviewed)
    const gone = [...before.values()].filter((one) => !next.has(one.session))
    const moved = [...next.values()].filter((one) => (before.has(one.session) ? before.get(one.session)!.state !== one.state : one.state !== null))
    this.unviewed.clear()
    for (const [id, one] of next) this.unviewed.set(id, one)
    for (const one of gone) if (!mine.has(one.session)) this.announce({ session: one.session, state: null, since: this.now() })
    for (const one of moved) {
      /* Back at work: what it said its last turn was is over (`tellAdopted`). */
      if (one.state === 'working') this.toldAdopted.delete(one.session)
      this.markWorking(one.projectPath, one.session, one.state, false)
      this.announce({ session: one.session, state: one.state, since: one.since })
      if (before.has(one.session)) this.noticeOf(one)
    }
    /* Said only where the list differs from what a follower was last handed (`changed`). */
    this.changed()
  }

  /**
   * Where each session `places` names is now (`headOf`): asked of the program's records once, and
   * kept until the record or what is running changes — a conversation is carried on only by a
   * process starting on it, which changes what is running. What is said in a conversation, and its
   * title, change without any of that: while one that is `listed` has no title or nothing said in
   * it, the records are read again every `REREAD_EVERY`.
   */
  private async headsOf(projectPath: string, places: Places, running: Extract<Running, { known: true }>, listed: (id: string) => boolean): Promise<{ heads: Map<string, string>; said: Set<string> }> {
    const ids = recordedIds(places)
    const live = new Set<string>(running.active.map((one) => one.session))
    for (const run of this.runs.values()) if (run.settled) live.add(run.settled)
    const stamp = JSON.stringify([ids, [...live].sort()])
    const kept = this.heads.get(projectPath)
    const wanting = (found: { heads: Map<string, string>; said: Set<string> }) => [...found.heads.values()].some((id) => listed(id) && (!found.said.has(id) || !this.titled.has(id)))
    if (kept?.stamp === stamp && (this.now() - kept.at < REREAD_EVERY || !wanting(kept))) return kept
    const held = new Map((await this.program.sessions(projectPath, ids)).map((one) => [one.id, one]))
    for (const one of held.values()) this.learn(one)
    const heads = new Map(ids.map((id) => [id, headOf(id, held, live)]))
    /* The conversations whose record holds something said in them: they have had a turn (`Unviewed`). */
    const said = new Set([...held.values()].filter((one) => spoken(one, projectPath)).map((one) => one.id))
    const found = { stamp, heads, said, at: this.now() }
    this.heads.set(projectPath, found)
    return found
  }

  /** Say a session's state to every page following: one this module has no run for. */
  private announce(stated: Stated): void {
    for (const follower of this.followers) follower.state(stated)
  }

  /** A background session nobody has a view of came to need the person, or finished its turn: noticed once. */
  protected noticeOf(one: Unviewed): void {
    if (one.state !== 'needs-you' && one.state !== 'finished') return
    /* Not news: no turn yet, or a question seen before (`needsYou`). */
    if (one.state === 'needs-you' && (!one.turned || one.seen)) return
    const at = one.at
    this.noticed += 1
    this.raise({
      seq: this.noticed,
      session: one.session,
      state: one.state,
      label: saidName({ label: one.label, projectPath: one.projectPath, id: one.session, words: this.ownTitles.get(one.session), branch: this.branches.get(one.session), started: one.started }),
      projectPath: one.projectPath,
      epic: at.epic,
      parts: at.parts.map((id, index) => at.partNames?.[index] || id),
      kehikko: at.kehikkoName ?? '',
      partIds: [...at.parts],
      ...(at.space ? { space: at.space } : {}),
      kehikkoKey: at.kehikko && 'key' in at.kehikko ? at.kehikko.key : null,
      at: this.now(),
    })
  }

  /* ---------------------------------------------------------------- *
   * The context meter, and Compact and Clear
   * ---------------------------------------------------------------- */

  /** Where a run's process is, as `agents --json` said it when it was asked at `at`. */
  protected placed(run: Run, listed: Active | null, at: number): void {
    const before = this.readiness(run)
    run.status = listed?.status ?? null
    run.statusAt = at
    if (run.status === 'idle') run.idleAt = Math.max(run.idleAt, at)
    if (this.readiness(run) !== before) void this.meter(run)
  }

  /**
   * A background session this run is a view of is on another conversation now: `/clear` typed in
   * it starts a new one in the same job (the handle stays; the session id is new — measured on
   * 2.1.310). Recorded as the place's session, as `track` does for a session in a terminal here;
   * the conversation it left stays listed, and can be opened again.
   */
  private async movedOn(run: Run, listed: Active, running?: Running): Promise<void> {
    await this.moveTo(run, listed.session, running)
    if (!run.ended && run.joined && run.settled === listed.session) run.joined = { ...listed, handle: listed.handle ?? run.joined.handle }
  }

  /** A session's context, from its transcript (read as it grows) and its own status line. Null when neither says anything. */
  async contextOf(projectPath: string, session: string): Promise<Context | null> {
    if (!this.program.isId(session)) return null
    const file = await recordFile(this.folderFor(projectPath, session) ?? projectPath, session)
    return contextOf(await this.gauges.read(file), this.statuses.get(session) ?? null)
  }

  /**
   * Where a run stands, for Compact and Clear (`readiness`) and for a message typed into it
   * (protocol 2.48.0, `DeliveryState`): idle at its prompt, busy with a turn (or a line just sent),
   * asking the person, with text the person typed and has not sent, or not known — with the
   * sentence Compact and Clear say for each.
   */
  standing(run: Run): { state: DeliveryState; why: string } {
    if (run.what !== 'session' || run.ended) return { state: 'unknown', why: 'The session is not running.' }
    if (!run.settled) return { state: 'unknown', why: 'Nothing has been said in this conversation yet.' }
    if (this.typing(run)) return { state: 'typing', why: 'Something is typed at Claude’s prompt and not sent. Send it or clear it first.' }
    const said: { at: number; idle: boolean; why: string; state: DeliveryState }[] = []
    const busy = 'Claude is working. Compact and Clear wait until it is back at its prompt.'
    const asking = 'Claude is waiting for an answer on screen.'
    if (run.secret !== null && run.state !== null) {
      said.push({ at: run.stateSince, idle: run.state === 'finished', why: run.state === 'needs-you' ? asking : busy, state: run.state === 'needs-you' ? 'asks' : 'busy' })
    }
    /*
     * A turn that ended with background tasks still running, by its own hook: Claude Code lists the process `busy` until
     * they finish (2.1.352), though it waits at its prompt. Only its hooks say a new turn began, and they do (`working`).
     * Read as busy, a message waited for a tool call that never came (Jalez/kehikko: Root not woken for 20 min).
     */
    const tasksOnly = run.secret !== null && run.state === 'finished' && run.background > 0 && run.status === 'busy'
    if (run.status !== null && !tasksOnly) {
      said.push({
        at: run.statusAt,
        idle: run.status === 'idle',
        why: run.status === 'waiting' ? asking : run.status === 'shell' ? 'A shell command is running in it.' : busy,
        /* A shell command typed at its prompt (`!`) runs in the terminal itself: nothing typed goes to Claude meanwhile. */
        state: run.status === 'waiting' ? 'asks' : run.status === 'shell' ? 'unknown' : 'busy',
      })
    }
    const newest = said.sort((a, b) => b.at - a.at)[0]
    if (!newest) return { state: 'unknown', why: 'It is not known yet whether Claude is waiting at its prompt.' }
    if (!newest.idle) return { state: newest.state, why: newest.why }
    /* A turn's end its own hook said (`Stop`) comes after the turn; `agents --json` may say `idle` before one begins. */
    const taken = newest.at === run.stateSince && run.state === 'finished' ? 0 : TAKEN_AFTER
    if (newest.at <= run.prompt.sentAt + taken) return { state: 'busy', why: 'Claude has not been seen at its prompt since a line was sent to it.' }
    /* Not what it prints: an idle program redraws when its terminal gains or loses the keyboard (measured), so printing says nothing here. */
    return { state: 'idle', why: '' }
  }

  /**
   * Whether the person has something at the prompt (#751): keys counted through this terminal and not sent,
   * or text in the input box on screen, whoever typed it — a background session's box is the session's, and
   * a draft from before this view attached, or from the same session attached elsewhere, never came through
   * these keys. Nothing is typed at the prompt while this holds: not Compact or Clear, not a message.
   */
  private typing(run: Run): boolean {
    if (run.prompt.chars > 0) return true
    let shown: string | null = null
    try {
      shown = run.screen.input?.() ?? null
    } catch {
      shown = null
    }
    return Boolean(shown)
  }

  /**
   * Type Kehikot's own line at the prompt and send it (#751): `text`, then Enter `ENTER_AFTER` later. The
   * person's keys that come meanwhile are held (`holding`), and handed on `HELD_AFTER` after the Enter, so
   * they begin a line of their own and none of them is sent inside this one. The caller has checked that
   * nothing is at the prompt (`standing`).
   */
  protected typeAtPrompt(run: Run, text: string, sent?: (ok: boolean) => void, canSubmit?: () => boolean): void {
    const { pty, settled, token } = run
    const holding: string[] = []
    run.holding = holding
    const attached = () => !run.ended && !this.isolated.has(run) && run.pty === pty &&
      run.settled === settled && run.token === token && run.holding === holding
    const release = () => {
      if (attached()) this.release(run)
      else if (run.holding === holding) run.holding = null
    }
    try {
      run.pty.write(text)
    } catch (error) {
      release()
      if (!sent) throw error
      sent(false)
      return
    }
    setTimeout(() => {
      try {
        if (!attached() || (canSubmit && !canSubmit())) {
          sent?.(false)
          release()
          return
        }
        pty.write('\r')
        sent?.(true)
      } catch {
        sent?.(false)
      }
      setTimeout(release, HELD_AFTER).unref?.()
    }, ENTER_AFTER).unref?.()
  }

  /** Say a run's context, and whether Compact and Clear can be pressed, to its viewers when it changed — and to `viewer` regardless. */
  protected async meter(run: Run, viewer?: Viewer): Promise<void> {
    if (run.what !== 'session' || run.ended) return
    const session = run.settled
    const context = session ? await this.contextOf(run.projectPath, session).catch(() => null) : null
    if (run.ended || run.settled !== session) return
    const said = { session: session ?? run.id, context, ready: this.readiness(run), limits: this.limits() }
    const text = JSON.stringify(said)
    if (viewer) viewer.say({ meter: said })
    const was = this.metered.get(run)
    if (was === text) return
    this.metered.set(run, text)
    for (const one of run.viewers) if (one !== viewer) one.say({ meter: said })
    const before = was ? (JSON.parse(was) as { session: string; context: Context | null }) : null
    if (!before || before.session !== said.session || JSON.stringify(before.context) !== JSON.stringify(context)) {
      for (const follower of this.followers) follower.context?.({ session: said.session, context })
    }
  }

  command(run: Run, which: Command): true | string {
    if (run.ended || this.isolated.has(run)) return 'The terminal is no longer attached.'
    return super.command(run, which)
  }

  private deliveryOwner(run: Run): boolean {
    if (!run.token || run.ended || this.isolated.has(run) || run.rested || (run.joined && !run.owned)) return false
    const read = readPlaces(run.projectPath)
    if (!read.ok) return false
    const id = run.settled ?? run.id
    const entry = read.value.sessions[id]
    if (!entry) return !run.settled && !!run.key && read.value.starting?.[run.key]?.token === run.token
    return entry.token === run.token && !entry.ignored && !isDetached(read.value, id) &&
      (run.placeless ? isPlaceless(read.value, id) : !!placeEntryFor(read.value, id) && homeOf(read.value, id) === run.key)
  }

  /**
   * The sessions a message may be typed into (protocol 2.48.0, `messageDelivery`), keyed by session
   * id. Every run of a session this process started and holds the terminal of — never a view of one
   * started elsewhere (no token, or `joined` and not `owned`) — where it stands (`standing`). And
   * every conversation of a watched project this module gave a token to, used in the last day, with a
   * place, that no run here holds: asleep (put away, or never opened since a restart), or, when its
   * background process is known to be working or asking, busy or asking — never typed into without
   * a terminal, and resumed only once it is not.
   */
  deliverySessions(): DeliverySession[] {
    const held = new Set<string>()
    this.deliveryProjects.clear()
    for (const [run, other] of this.isolated) {
      held.add(run.id)
      held.add(run.settled ?? run.id)
      held.add(other)
    }
    return deliverySessions({
      runs: this.runs.values(), held,
      eligible: run => !run.token || this.deliveryOwner(run),
      listed: (key, project) => this.deliveryProjects.set(key, project),
      wakeHeld: run => this.wakesHeld(run),
      state: run => this.deliveryState(run),
      settings: readSettings,
      projects: this.projects,
      read: readPlaces,
      place: placeEntryFor,
      asleep: this.asleep,
      remember: (id, projectPath, at, entry) => this.asleep.set(id, { projectPath, place: placeOf(at), background: Boolean(entry.background) }),
      answersOnly: this.answersOnly,
      wakes: this.wakes,
      unviewed: this.unviewed,
      since: () => this.now() - ASLEEP_FOR,
    })
  }

  /** Whether a run's wakes are held (`wakeHeld`), letting the hold go once the person typed into it or has it on screen. */
  private wakesHeld(run: Run): boolean {
    const since = this.wakeHeld.get(run.id)
    if (since === undefined) return false
    if (run.typedAt <= since && run.looking.size === 0) return true
    this.wakeHeld.delete(run.id)
    this.log(`claude: ${run.settled ?? run.id} is woken by messages again — the person is in it`)
    return false
  }

  /** The run that holds a session now, by its current conversation id. */
  private runOf(key: string): Run | null {
    for (const run of this.runs.values()) if (run.what === 'session' && !run.ended && (run.settled ?? run.id) === key) return run
    return null
  }

  /**
   * Type messages (`typedMessages`: Kehikot's frame around each sender's words) into a session's
   * prompt as one bracketed paste and send it, through the pty the person's keys go to, exactly as
   * Compact and Clear are typed. At its prompt, or while it works — Claude Code takes a line typed
   * during a turn as the next prompt; the protocol's loop waits for its prompt (`queues: false`, #751),
   * since a working session hears its messages between tool calls (`PostToolUse`, #558) with nothing
   * typed. Never into a question on screen, nor while the person has text at the prompt or is typing
   * (`typing`); their keys that come while it is typed wait for its Enter (`typeAtPrompt`). Reject before input, report uncertainty after a partial write.
   */
  async deliver(key: string, text: string, messages: readonly AgentMessage[] = []): Promise<Dispatch> {
    const run = this.runOf(key)
    if (!run || !this.deliveryOwner(run)) return 'rejected'
    const state = this.deliveryState(run)
    if (state !== 'idle') return 'rejected'
    const wake = () => readSettings(run.projectPath).wakeOnMessages && (!this.wakeHeld?.has(run.id) || !this.wakesHeld(run))
    if (!text.trim() || run.holding || !wake()) return 'rejected'
    const before = run.prompt
    const now = this.now()
    const pending = { chars: 0, sentAt: now + ENTER_AFTER }
    const canSubmit = () => {
      if (run.prompt !== pending || pending.chars !== 0) return false
      if (this.runOf(key) !== run || !this.deliveryOwner(run) || !wake()) return false
      // The pending send timestamp and the paste echoed in the box are ours.
      // Keep current hook and process reports, including any new permission request.
      return this.deliveryState({ ...run, prompt: before, screen: { ...run.screen, input: () => null } }) === 'idle'
    }
    run.prompt = pending
    run.stirredAt = now
    if (!await new Promise<boolean>(sent => this.typeAtPrompt(run, pasted(text), sent, canSubmit))) return 'unknown'
    this.wokeFor.set(run.id, now)
    /* A reply the person sent from the Inbox answers it; a module's or another session's note does not. */
    const session = run.settled
    if (session && messages.some(one => one.answerItem)) this.resolve(run.projectPath, session, entry => inboxDecisions(entry, session, messages, now))
    this.log(`claude: a message came for ${run.settled ?? run.id}, ${state === 'idle' ? 'idle at its prompt' : 'working'}; typed into it`)
    return 'submitted'
  }

  /** What a session's door log last said, by conversation: read again only when the log changed (`doorLogStamp`). */
  private readonly doorLogsRead = new Map<string, { stamp: number; dead: number | null }>()
  /** The reconnects typed, by conversation: for which failure, and when (`shouldRevive`). */
  private readonly revived = new Map<string, { failure: number; at: number }>()

  /**
   * A session whose Kehikot door went dead gets Claude Code's own `/mcp reconnect` typed at its prompt (#801,
   * `deadDoor.ts`): Claude Code stopped listing the door's tools and never asks again, and that line is the only way
   * back. Only while it is idle there with nothing typed and nobody typing (`deliveryState`), never into a turn or a
   * question; at most once per failure and once in `REVIVE_QUIET_MS`; logged. Called on a clock (`REVIVE_EVERY`).
   */
  reviveDoors(): void {
    const logsOf = this.options.doorLogs ?? ((cwd: string) => doorLogDir(cwd, HOST_DOOR_MODULE))
    for (const run of this.runs.values()) {
      if (run.what !== 'session' || run.ended || run.rested || !run.settled) continue
      const session = run.settled
      /* Claude Code files its logs under the folder the session's own process started in: a view of a background one (`joined`) is not that process. */
      const dirs = [...new Set([run.cwd, this.folderFor(run.projectPath, session), run.projectPath].filter((one): one is string => Boolean(one)))].map(logsOf)
      const stamp = Math.max(0, ...dirs.map(doorLogStamp))
      if (!stamp) continue
      let read = this.doorLogsRead.get(session)
      if (!read || read.stamp !== stamp) {
        read = { stamp, dead: deadSince(dirs.flatMap(readDoorLog), session) }
        this.doorLogsRead.set(session, read)
        while (this.doorLogsRead.size > 512) this.doorLogsRead.delete(this.doorLogsRead.keys().next().value!)
      }
      const now = this.now()
      if (!shouldRevive(read.dead, this.revived.get(session), now)) continue
      if (this.deliveryState(run) !== 'idle') continue
      this.revived.set(session, { failure: read.dead!, at: now })
      while (this.revived.size > 512) this.revived.delete(this.revived.keys().next().value!)
      run.prompt = { chars: 0, sentAt: now + ENTER_AFTER }
      run.stirredAt = now
      const line = `/mcp reconnect ${HOST_DOOR_MODULE}`
      this.typeAtPrompt(run, line)
      this.log(`claude: ${session} lost Kehikot's tools at ${new Date(read.dead!).toISOString()} (Claude Code stopped listing its door); typed ${line} at its prompt`)
    }
  }

  /**
   * Resume an asleep session for a message (protocol 2.48.0), the way a place resumes one: in the
   * background, with the messages as its first prompt (`launch`), or — when its background process
   * still runs, or this copy cannot run one there — opened here with no viewer and typed into once it
   * is at its prompt. Never one open in another process, or running in the background that this
   * module did not start there.
   */
  async resumeFor(key: string, text: string, messages: readonly AgentMessage[] = []): Promise<Dispatch> {
    const where = this.asleep.get(key)
    if (!where || this.runOf(key) || this.blockedSession(where.projectPath, key) ||
        this.readBackgroundHandoff(this.backgroundHandoffFile(where.projectPath, key))) return 'rejected'
    const file = (await this.program.find()).file
    if (!file) return 'rejected'
    const running = await this.running(file)
    const { background, open } = this.others(running, key)
    if (open && !background) {
      this.log(`claude: a message came for ${key}, which is open in another process — not resumed`)
      return 'rejected'
    }
    if (background && !where.background) {
      this.log(`claude: a message came for ${key}, which runs in the background where this module did not start it — not resumed`)
      return 'rejected'
    }
    const run = await this.start(where.projectPath, key, {
      what: 'session',
      projectPath: where.projectPath,
      projectId: await projectIdAt(where.projectPath),
      place: where.place,
      session: key,
      unwatched: true,
      cols: 120,
      rows: 40,
      ...(background ? {} : { line: text }),
    })
    if ('code' in run) {
      this.log(`claude: a message came for ${key}, which could not be resumed — ${run.why}`)
      return background ? 'rejected' : 'unknown'
    }
    this.log(`claude: a message came for ${key}, asleep; resumed${run.lined ? ' with it as its first prompt' : ', and it is typed in at its prompt'}`)
    /* Woken for the question it keeps open: not again for the same one (#694). */
    this.wakes.woke(key)
    if (run.lined) {
      this.resolve(where.projectPath, key, entry => inboxDecisions(entry, key, messages, this.now()))
      return 'submitted'
    }
    const until = this.now() + RESUME_READY_MS
    while (!run.ended && this.now() < until) {
      if (this.standing(run).state === 'idle') return this.deliver(run.settled ?? run.id, text, messages)
      await new Promise((done) => setTimeout(done, 500))
    }
    return 'rejected'
  }

  /**
   * Start a NEW conversation for one of Kehikot's own tasks (`agent.tasks`, protocol 2.88.0), fed
   * `brief` as its first prompt, filed under `place` like any conversation a place starts. The way
   * `resumeFor` starts one: `start` with no viewer, in the background with the brief as its first
   * prompt (`launch`), or — when this copy cannot run one there — in this module's terminal. Its id is
   * the one `find`, `bring` and the record use.
   *
   * The brief is the first prompt on the command line either way. In a terminal Claude Code may ask the
   * person something before it takes one (whether to trust the folder), and it is Claude Code that holds
   * the brief until then and takes it once: nothing is typed here, so nothing is ever typed into that
   * question. It has the brief when it has recorded the conversation or reported a turn. One that has
   * not within the wait is a failure, in words, and goes on running for the person to answer; one whose
   * terminal ends first (answered no, this module stopping) takes the brief with it.
   */
  async startTask(projectPath: string, place: NamedPlace, brief: string, title: string, handle?: string, step?: TaskStep, prepare = false, folder?: string | null, placeless = false): Promise<{ ok: true; session: string } | { ok: false; why: string }> {
    const root = projectRoot(projectPath)
    if (!root.ok) return { ok: false, why: root.error }
    const project = root.value
    /* The handle `start` answered (protocol 2.99.0) is where the task is, until the program says its id. */
    if (handle) this.taskHandles.set(handle, { session: null, projectPath: project, place })
    this.know(project)
    /* A first prompt is never to read as a flag (`backgroundArgs`, `fresh`). One that only reads is told so first (protocol 2.126.0). */
    const said = prepare ? `${PREPARE_SAYS.brief}\n\n${brief}` : brief
    const line = said.trimStart().startsWith('-') ? `Task: ${said}` : said
    const run = await this.start(project, this.program.newId(), {
      what: 'session',
      projectPath: project,
      projectId: await projectIdAt(project),
      place,
      session: null,
      unwatched: true,
      cols: 120,
      rows: 40,
      line,
      ...(prepare ? { prepare: true as const } : {}),
      task: true,
      ...(placeless ? { placeless: true as const } : {}),
      ...(folder ? { folder } : {}),
    })
    if ('code' in run) {
      this.log(`claude: a task could not be started in ${project} — ${run.why}`)
      if (handle) this.taskHandles.set(handle, { session: null, projectPath: project, place, failed: run.why })
      return { ok: false, why: run.why }
    }
    const session = run.settled ?? run.id
    this.tasks.set(session, { projectPath: project, place, ...(step ? { step } : {}) })
    if (handle) this.taskHandles.set(handle, { session, projectPath: project, place })
    while (this.taskHandles.size > 256) this.taskHandles.delete(this.taskHandles.keys().next().value!)
    if (this.tasks.size > 256) this.tasks.delete(this.tasks.keys().next().value!)
    this.give(session, title)
    /* Filed under its place at once, with its title, before its program has recorded it. */
    const written = born(project, place, session, run.token, { handle: run.id, label: title, title, ...(step ? { step } : {}), ...(prepare ? { prepare: true } : {}), task: true, ...(placeless ? { placeless: true } : {}), folder: run.folder ?? null })
    if (!written.ok) this.log(`claude: ${written.error}`)
    this.changed()
    this.log(`claude: a task started ${session} in ${project} with its brief as its first prompt`)
    if (run.joined) return { ok: true, session }
    /* In this module's terminal: started once it has the brief (this runs after `start` answered,
       protocol 2.99.0, so it is waited for). One that ends first did not start. */
    const until = this.now() + RESUME_READY_MS
    for (;;) {
      const ended = run.ended
      await this.settle(run).catch(() => {})
      if (hadTurn(run)) return { ok: true, session: run.settled ?? session }
      if (ended) {
        const said = this.backgroundRefused.get(project)
        const why = `${this.program.name} ended before it was ready for the task${said ? ` (${said.replace(/\.$/, '')})` : ''}`
        if (handle) this.taskHandles.set(handle, { session: null, projectPath: project, place, failed: why })
        return { ok: false, why }
      }
      if (this.now() >= until) break
      await new Promise((done) => setTimeout(done, 250))
    }
    this.log(`claude: ${session} has not taken its task within ${Math.round(RESUME_READY_MS / 1000)} s`)
    return { ok: false, why: `${this.program.name} has not taken the task. It may be asking you something first, such as whether to trust this folder. Open the conversation and answer it: the task is then given, once. If it ends first, start the task again.` }
  }

  /**
   * Where a conversation is, for the page that shows it alone (`agent.tasks`'s view): the project and
   * place of the run holding it, or of a task started here. Null for one this process knows nothing of.
   */
  /**
   * The folder a conversation runs in when it is not its project (the kit's `inFolders`): its live run's, else the one
   * its record kept at birth (`folder`), else null — the project, as for every conversation recorded before.
   */
  folderFor(projectPath: string, id: string): string | null {
    for (const run of this.runs.values()) {
      if (run.what === 'session' && (run.settled === id || run.id === id) && run.folder) return run.folder
    }
    return recordedFolder(projectPath, id)
  }

  taskAt(asked: string): { projectPath: string; place: NamedPlace } | null {
    /* A handle `start` answered (protocol 2.99.0): its conversation once known, where it was started until then. */
    const handled = this.taskHandles.get(asked)
    if (handled && !handled.session) return { projectPath: handled.projectPath, place: handled.place }
    const session = handled?.session ?? asked
    const run = this.find(session)
    if (run && run.what === 'session' && !run.ended) return { projectPath: run.projectPath, place: run.at ?? run.place ?? this.tasks.get(session)?.place ?? NOWHERE }
    return this.tasks.get(session) ?? null
  }

  /**
   * The flags a conversation started for a space is run with: the person's "Permission mode for runs that spaces start"
   * (`spaceRunMode`), when this copy lists that mode. One it does not list is said in the log, and the run gets the
   * person's own default rather than not running.
   */
  private spaceRunFlags(projectPath: string, able: Able): string[] {
    const mode = readSettings(projectPath).spaceRunMode
    if (mode === SPACE_RUN_YOURS || !this.program.permits) return []
    const flags = this.program.permits(mode, able)
    if (!flags.length) this.log(`claude: this ${this.program.name} does not list the permission mode "${mode}", so a run for a space starts in your own default mode`)
    return flags
  }

  /** What each session's open permission question asks, by session, as its own plugin said it (`context`); at most 256. */
  private readonly permissionAsks = new Map<string, Waiting>()
  /**
   * The newest permission question of each session, kept past its next hook; at most 256. A subagent's prompt stays open
   * while the rest of the session goes on and reports, so a hook is no proof it was answered: `blockedState` says it
   * again for as long as the program's own dialog is up (`status: waiting`), and drops it once it is not.
   */
  private readonly lastAsks = new Map<string, Waiting>()
  /**
   * Wakes held back (Jalez/kehikko#794). A session woken by a message whose turn then ended without finishing, asking or
   * setting up a wake (a stall: with its doors down it could do nothing and said it was blocked) is not woken for messages
   * again until something changes: the person types into it or has it on screen, or it reaches this module's door again
   * (`tell_finished`). Messages wait meanwhile and are said when it next works, or typed once the hold is let go. Driven
   * by news, never a timer. By run id: when it was woken (`wokeFor`), and since when its wakes are held (`wakeHeld`).
   */
  private readonly wokeFor = new Map<string, number>()
  private readonly wakeHeld = new Map<string, number>()
  /** What a blocked background job's transcript says it waits on (`blocked.ts`), by session: the hook's word, where there is one, wins. */
  private readonly tailAsks = new Map<string, Waiting>()
  /** The last reading of each blocked job's transcript tail, by session, kept while the file has not grown. */
  private readonly tails = new Map<string, { key: string; verdict: Verdict }>()

  /** The tasks started here (`startTask`), by session: where each was started. */
  private readonly tasks = new Map<string, { projectPath: string; place: NamedPlace; step?: TaskStep }>()

  /** What Claude Code last said when it would not run a conversation in the background, by project: the reason a task gives when its terminal also ends. */
  private readonly backgroundRefused = new Map<string, string>()

  /** The handles `start` answered (protocol 2.99.0), by handle: the conversation once its program said it. */
  private readonly taskHandles = new Map<string, { session: string | null; projectPath: string; place: NamedPlace; failed?: string }>()

  /** A handle `start` answered (protocol 2.99.0), and the conversation it stands for (null while starting); null for anything else. */
  handled(asked: string): { session: string | null; failed?: string } | null {
    const one = this.taskHandles.get(asked)
    return one ? { session: one.session, ...(one.failed ? { failed: one.failed } : {}) } : null
  }

  /** The conversation a handle `start` answered stands for, once known; the id itself for anything else. */
  sessionOf(asked: string): string {
    return this.taskHandles.get(asked)?.session ?? asked
  }

  /** Whether the person allowed the session behind a token to act on messages (protocol 2.43.0): its project's setting. */
  actsOnMessages(token: string): boolean {
    const started = this.startedOf(token)
    return started ? readSettings(started.projectPath).actOnMessages : false
  }

  /**
   * A session's own status line saying where it is (`POST /api/status`, from statusline.sh):
   * believed only with the place token this module wrote into that session's plugin, for a
   * session that token's conversation is — and of it only numbers, the session and the model's
   * name are kept (`readStatus`). False for anything else; the caller answers every such thing alike.
   */
  heardStatus(session: string, token: string | null, raw: unknown): boolean {
    if (!token || !PLACE_TOKEN.test(token) || !this.program.isId(session)) return false
    const status = readStatus(raw, this.now())
    if (!status || status.session !== session) return false
    if (!this.holds(token, session)) {
      if (!this.unbelieved.has(session)) this.log(`claude: a status line report for ${session} was not believed: no conversation of that token's project`)
      this.unbelieved.add(session)
      if (this.unbelieved.size > 512) this.unbelieved.delete(this.unbelieved.values().next().value!)
      return false
    }
    this.statuses.delete(session)
    this.statuses.set(session, status)
    while (this.statuses.size > 512) this.statuses.delete(this.statuses.keys().next().value!)
    const was = JSON.stringify(this.limits())
    const heard = readLimits(raw, status.at)
    this.heardLimits = mergeLimits(this.heardLimits, heard, status.at)
    // Only the reporting session met this limit. Other sessions share the meter, not its event.
    const reset = Math.max(0, ...[heard?.hours, heard?.week].map(w => w && w.used >= 100 ? w.resets : 0))
    const started = reset > status.at ? this.startedOf(token) : null
    if (started) {
      markSession(started.projectPath, session, entry => {
        if (entry.exhausted && entry.exhausted.reset >= reset) return false
        entry.exhausted = { since: entry.exhausted && entry.exhausted.reset > status.at ? entry.exhausted.since : status.at, reset }
        return true
      })
      this.reportLimit(session, started.projectPath, status.at, reset)
    }
    /* The allowance is the account's: a new figure from any session is said under every session on screen. */
    const allowance = JSON.stringify(this.limits()) !== was
    for (const run of this.runs.values()) {
      if (run.what !== 'session' || run.ended) continue
      if (run.settled === session || run.id === session || (allowance && run.viewers.size > 0)) void this.meter(run)
    }
    return true
  }

  private readonly limited = new Map<string, { row: ActivityRow; reset: number; timer: ReturnType<typeof setTimeout> }>()

  private reportLimit(session: string, project: string, now: number, reset: number): void {
    const old = this.limited.get(session)
    if (old && old.reset >= reset) return
    if (old) clearTimeout(old.timer)
    const read = readPlaces(project)
    const place = read.ok ? rowPlace(placeEntryFor(read.value, session)) : undefined
    const row: ActivityRow = {
      id: session + ':limit', event: OUT_OF_USAGE, session, project, place,
      state: 'attention', label: 'Claude usage limit reached', since: old && old.reset > now ? old.row.since : now,
      detail: 'Claude is out of usage until ' + new Date(reset).toLocaleString() + '.',
    }
    const timer = setTimeout(() => {
      this.limited.delete(session)
      this.changed()
    }, reset - this.now())
    timer.unref?.()
    this.limited.set(session, { row, reset, timer })
    this.changed()
  }

  /** The subscription allowance as it stands now (usage.ts), or null when nothing is known. */
  limits(): Limits | null {
    return limitsNow(this.heardLimits, this.now())
  }

  /**
   * Whether a status line report for `session` is believed from the plugin holding `token`: a token
   * this module gave a session it started, for a conversation of the same project — its run here,
   * or one the project's record lists. Not narrower: a conversation cleared into a new one in the
   * same process keeps the plugin, and so the token, of the one before it (and the record files
   * the new one without it). The most a report can do is misstate a meter of that project.
   */
  private holds(token: string, session: string): boolean {
    const started = this.startedOf(token)
    if (!started) return false
    for (const run of this.runs.values()) {
      if (run.what === 'session' && !run.ended && (run.settled === session || run.id === session) && (run.token === token || sameProject(run, started.projectPath, started.projectId))) return true
    }
    const read = readPlaces(started.projectPath)
    return read.ok && Object.hasOwn(read.value.sessions, session)
  }

  waitingDetail(id: string) {
    const run = this.find(id)
    return {
      detail: needsYouDetail(run?.waiting ?? this.permissionAsks.get(id) ?? this.tailAsks.get(id), null),
      since: run?.stateSince ?? this.unviewed.get(id)?.since,
    }
  }

  activeState(id: string): State | null {
    const run = this.find(id)
    return run && !run.ended && !run.rested ? run.state : this.unviewed.get(id)?.state ?? null
  }

  /** The run a session id names — by the recorded id once settled. */
  find(id: string): Run | null {
    for (const run of this.runs.values()) {
      if (run.what === 'session' && !run.ended && !this.isolated.has(run) && (run.settled ?? run.id) === id) return run
    }
    return null
  }

  /** The sessions running now, oldest first. */
  sessions(): Run[] {
    return [...this.runs.values()].filter((run) => run.what === 'session' && !run.ended).sort((a, b) => a.startedAt - b.startedAt)
  }

  /**
   * Open a session for a viewer: attach to it if it is running, start it if
   * it is not. `session: null` is a new one.
   *
   * A new one is started `fresh` under an id minted here. An id that was
   * ASKED for is opened only if the program holds a record for it on this
   * machine, and then it is `resume`d. One it holds nothing for is refused —
   * whatever `places.json` says about it. That file travels with the project
   * and a transcript does not: the id may be a session on another computer,
   * or one whose transcript has been cleaned away here, and starting the
   * program fresh under it would be a new, empty conversation wearing the
   * old one's id — and, back on the other computer, a clash with the real
   * one.
   */
  async open(asked: Extract<Opening, { what: 'session' }>, viewer: Viewer): Promise<Run | Refusal> {
    const root = projectRoot(asked.projectPath)
    if (!root.ok) return { code: CLOSED.refused, why: root.error }
    const projectPath = root.value
    if (!asked.session) {
      const read = readPlaces(projectPath)
      if (!read.ok) return { code: CLOSED.refused, why: read.error }
      const attached = attachedIds(read.value, placeKey(asked.place))
      if (attached.length > 1) return { code: CLOSED.refused, why: new AttachmentConflict().message }
      if (attached.length) asked = { ...asked, session: attached[0]! }
    }
    if (asked.session && this.blockedSession(projectPath, asked.session)) return { code: CLOSED.refused, why: 'This terminal switched conversations. Close it before reopening.' }
    this.know(projectPath)

    /* A sub-agent's conversation recorded as the place's (the kit's rule, the same in every agent module): never
       resumed by itself but as the conversation that spawned it, which the record is rewritten to; one whose parent
       is not here is said in plain words. Claude Code's sub-agents share their parent's id, so this finds itself. */
    if (asked.session && !this.find(asked.session) && !this.readBackgroundHandoff(this.backgroundHandoffFile(projectPath, asked.session))) {
      const key = JSON.stringify([projectPath, asked.session])
      const lookup = this.resolving.get(key) ?? this.topOf(projectPath, asked.session)
      this.resolving.set(key, lookup)
      const top = await lookup.finally(() => {
        if (this.resolving.get(key) === lookup) this.resolving.delete(key)
      })
      if (top && 'code' in top) return top
      if (top && 'orphan' in top) return { code: CLOSED.orphaned, why: ORPHANED }
      if (top && top.id !== asked.session) {
        viewer.say({ session: top.id })
        asked = { ...asked, session: top.id }
      }
    }

    const running = asked.session ? this.find(asked.session) : null
    if (running) {
      if (!this.claim(running, projectPath, asked.projectId ?? null)) return { code: CLOSED.refused, why: 'That session is running in another project.' }
      this.remember(running, asked.place)
      this.attach(running, viewer, asked.cols, asked.rows, 'attached', !asked.unwatched)
      return running
    }

    const id = asked.session ?? this.program.newId()
    const inFlight = this.starting.get(id)
    const started = inFlight ?? this.start(projectPath, id, asked)
    if (!inFlight) {
      this.starting.set(id, started)
      const release = () => this.starting.delete(id)
      void started.then(release, release)
    }
    const run = await started
    if ('code' in run) {
      /* Said before the socket closes: a close reason is 123 bytes, and this is what the page asks its person with. */
      if (run.elsewhere) viewer.say({ elsewhere: run.elsewhere, session: id })
      return run
    }
    this.attach(run, viewer, asked.cols, asked.rows, inFlight ? 'attached' : run.joined && !run.owned ? 'background' : run.copyOf ? 'copy' : run.settled ? 'resumed' : 'new', !asked.unwatched)
    return run
  }

  /** A conversation a host just filed under another place (`bring`, hostServices.ts): the run holding it takes it at once (the kit's `holding`). */
  holding(session: string, place: NamedPlace | null): boolean {
    return this.tokens.holding(session, place)
  }

  /** The projects this server has been told of (by a page, an open or a report), resolved. */
  knownProjects(): string[] {
    return [...this.projects]
  }

  /** The host that started this module (protocol 2.95.0), or null when nobody did. */
  host(): string | null {
    return this.options.host !== undefined ? this.options.host : startingHost()
  }

  private toolCalls: ToolCalls | null = null
  /** When each session last called a tool, told to the host (the agent kit's `run/tool-calls`). Made at first use: `host()` reads the options. */
  private get calls(): ToolCalls {
    return (this.toolCalls ??= new ToolCalls(this.options.tools ?? (this.host() === null ? null : toolReporter({ module: ID }))))
  }

  /** One tool call of the session a hook's token names. Whatever goes wrong here is never the hook's trouble: its answer stands. */
  private called(token: string | null, phase: 'pre' | 'post'): void {
    try {
      if (token && PLACE_TOKEN.test(token) && this.startedOf(token)) this.calls.note(token, phase)
    } catch (error) {
      this.log(`claude: a tool call could not be told to Kehikot — ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /**
   * The doors each conversation's process holds that are not where the host's door is now, by token:
   * set when `repairKept` rewrote its kept file under it, cleared when it is started or woken again.
   * What the line offering a restart says (`doorsChanged`).
   */
  private readonly moved = new Map<string, string[]>()

  /**
   * Claim a conversation's kept folder from before 2.95.0 for this host (`claimable`): its saved
   * options name that folder, so a woken conversation reads the files written there. Never throws.
   */
  private async claimLegacy(token: string, projectPath: string): Promise<void> {
    const host = this.host()
    const legacy = host ? legacyKeptDirOf(token, this.options.configBase) : null
    if (!host || !legacy) return
    try {
      if (await claimable(legacy, projectPath, host, this.options.answers ?? ((origin) => answersAt(origin)))) await writeKeptOwner(legacy, host)
    } catch {
      /* Left as it was: a woken conversation is then carried on with a folder of its own. */
    }
  }

  /**
   * Put every background conversation of a project back on the host that started this module: its
   * kept doors file rewritten when anything in it is not that host's stable door (`keptProblems`) —
   * a door at a module's old port, or at another host, such as a scratch copy an agent ran that
   * wrote over the person's files. The doors are asked of the host again, or, when it does not
   * answer, the ones the file named are moved onto its stable address. Claude Code reads the file
   * when the conversation starts or is woken, not when `/mcp` reconnects, so a conversation running
   * now keeps the old doors until it restarts: its view says so, with a restart (`doorsChanged`).
   */
  async repairKept(projectPath: string): Promise<number> {
    const host = this.host()
    if (!host) return 0
    const read = readPlaces(projectPath)
    if (!read.ok) return 0
    let repaired = 0
    for (const [id, entry] of Object.entries(read.value.sessions)) {
      if (!entry.background || !entry.token || !PLACE_TOKEN.test(entry.token)) continue
      const token = entry.token
      await this.claimLegacy(token, projectPath)
      const kept = keptDirOf(token, this.options.configBase, host)
      const problems = keptProblems(kept, host)
      if (!problems.length) continue
      const had = keptDoors(kept)
      const at = placeEntryFor(read.value, id)
      const place = at ? placeOf(at) : null
      const kehikko = place?.kehikko && 'key' in place.kehikko ? place.kehikko.key : null
      const projectId = await projectIdAt(projectPath)
      const asked = await this.startPlace({ projectPath, projectId, token, kehikko, messages: false }).catch(() => null)
      /* Not answered: the doors it was last handed, onto the stable address (`lastHanded`); a module's raw port says nothing of which module, and goes. */
      const doors = asked?.answered && asked.doors ? asked.doors : lastHanded(had, host, token) ?? []
      try {
        await writeKeptConfig(doors, kept)
        if (place) this.issue(token, { projectPath, projectId, place }, kept)
        repaired += 1
        this.moved.set(token, had.filter((door) => !isStableDoor(door.url, host)).map((door) => door.name))
        this.log(`claude: ${id}'s kept doors named ${problems.length} address${problems.length === 1 ? '' : 'es'} not on ${host}; rewritten onto its stable doors — the conversation picks them up when it restarts`)
      } catch (error) {
        this.log(`claude: ${id}'s kept doors could not be rewritten — ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return repaired
  }

  /** Remember where a token was given out; a background conversation's also in its kept folder. */
  /**
   * What a session is started with from the host: its doors and the skills the person wrote for its
   * kehikko (protocol 2.53.0), in one ask (`hostPlace`). A test's stand-in `doors` is asked for the
   * doors, and its `place`, when it has one, for the skills.
   */
  private async startPlace(asked: DoorsAsked): Promise<{ doors: SessionDoor[] | null; kehikkoSkills: KehikkoSkill[] | null; answered: boolean }> {
    /* This module's own door is always among them, with the token (`withOwnDoor`, issue #80). */
    const host = this.host()
    let handed: SessionDoor[] | null
    let kehikkoSkills: KehikkoSkill[] | null
    if (this.options.doors) {
      const doors = await this.options.doors(asked).catch(() => null)
      const placed = this.options.place ? await this.options.place(asked).catch(() => null) : null
      handed = doors && onStartingHost(doors, host, asked.token)
      kehikkoSkills = placed?.kehikkoSkills ?? null
    } else {
      const got = await hostPlace(asked).catch(() => null)
      handed = got?.doors ?? null
      kehikkoSkills = got?.kehikkoSkills ?? null
    }
    const kept = PLACE_TOKEN.test(asked.token) ? keptDirOf(asked.token, this.options.configBase, host) : null
    if (handed) {
      const doors = withOwnDoor(handed, host, asked.token) ?? handed
      if (kept) await this.keepHanded(kept, doors)
      return { doors, kehikkoSkills, answered: true }
    }
    /*
     * No answer in time (Jalez/kehikko#691: a host just restarted). Never a start with no door of its own — the agent
     * would fall back to the person's saved entries, which carry no token, and the conversation would not be known as a
     * session: the doors it was last handed, each with its token (`lastHanded`). Not asked again here: the session's
     * next hook asks the host anyway (`askedHost`), and keeps what it hands.
     */
    const last = lastHanded(kept ? await keptDoorsRead(kept) : [], host, asked.token)
    if (last?.length) this.log('claude: the host handed no doors in time; the session starts with the doors it was last handed, each carrying its key')
    return { doors: last, kehikkoSkills, answered: false }
  }

  /** Keep the doors a conversation was handed, in its kept folder: what it starts with when the host does not answer in time. Written only when they changed. */
  private async keepHanded(kept: string, doors: readonly SessionDoor[]): Promise<void> {
    await writeKeptConfig(doors, kept).catch((error: unknown) => {
      this.log(`claude: the session's doors could not be kept — ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  /** The host's answer for a session's hook (context.ts, guard): asked anyway at its natural events, and what it hands is kept (`keepHanded`). */
  private async askedHost(asked: DoorsAsked, current?: () => boolean): Promise<HostPlace | null> {
    const got = await (this.options.place ?? hostPlace)(asked)
    if (current?.() === false) return null
    if (got?.doors?.length && PLACE_TOKEN.test(asked.token)) {
      const host = this.host()
      await this.keepHanded(keptDirOf(asked.token, this.options.configBase, host), withOwnDoor(got.doors, host, asked.token) ?? got.doors)
    }
    return got
  }

  /** Remember where a token was given out (the kit's `issue`), and keep it in `kept` when one is named. */
  private issue(token: string, started: Started, kept: string | null = null): void {
    this.tokens.issue(token, started)
    if (kept) this.keepPlace(kept, started)
  }

  /** Where a session was started, kept in its folder: known at once (keptTexts.ts); the file is written without holding the thread. */
  private keepPlace(kept: string, started: Started): void {
    writeKeptPlace(kept, { projectPath: started.projectPath, projectId: started.projectId, /* Spelled whole: the kehikko it was started on is said back. */ key: olderKey(started.place), ...(started.place.kehikkoName ? { kehikkoName: started.place.kehikkoName } : {}), ...(started.place.partNames ? { partNames: started.place.partNames } : {}) }).catch((error: unknown) => {
      this.log(`claude: where the session was started could not be kept — ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  /** Where the conversation behind a token was started: its run, what this process gave out, or its kept folder (the kit's `startedOf`). Null for a token this module never gave out. */
  startedOf(token: string): Started | null {
    return this.isolatedToken(token) ? null : this.tokens.startedOf(token)
  }

  /** The names of the doors the conversation behind a token was started with, when known (the kit's `doorNamesOf`). */
  doorNamesOf(token: string): string[] | null {
    return this.tokens.doorNamesOf(token)
  }

  /** The doors the conversation behind a token was started with, with their URLs, when known: whether its door of this module carries its place (protocol 2.66.0). */
  doorsHandedTo(token: string): { name: string; url: string; module?: string }[] | null {
    const run = [...this.runs.values()].find((one) => one.what === 'session' && one.token === token && !one.ended)
    if (run?.doors.length) return handedDoors(run.doors, this.port())
    const kept = keptDoors(keptDirOf(token, this.options.configBase, this.host()))
    return kept.length ? handedDoors(kept, this.port()) : null
  }

  /** The skills the conversation behind a token has: what its plugin lists (`heldSkills`), from its run or its kept folder. Null when unknown. */
  skillsOf(token: string): string[] | null {
    const run = [...this.runs.values()].find((one) => one.what === 'session' && one.token === token && !one.ended)
    return heldSkills(run?.plugin) ?? heldSkills(join(keptDirOf(token, this.options.configBase, this.host()), 'plugin'))
  }

  /**
   * A session's own hook asking what it is to be told (`POST /api/context`, see context.ts): its
   * place and the modules on its kehikko at a start, what changed at a prompt — and the
   * conversation filed under the place it was started at when it belongs nowhere yet.
   */
  async context(event: string, session: string, token: string | null, payload?: unknown): Promise<HookAnswer | null> {
    if (token && this.isolatedToken(token)) return null
    // Validate the conversation before accepting a permission request or any hook content.
    const run = token && PLACE_TOKEN.test(token) ? [...this.runs.values()].find((one) => one.what === 'session' && !one.ended && one.token === token) : undefined
    if (run && (event === 'SessionStart' || event === 'UserPromptSubmit') && this.program.isId(session) && session !== (run.settled ?? run.id)) await this.moveTo(run, session).catch(() => {})
    const current = () => !token || ((!run || !run.ended) && this.hookMatches(session, token))
    if (!current()) return null
    if (event === 'PostToolUse') this.called(token, 'post')
    /* A hook is the session alive: its folders made new, so the night's clean of the temporary folder leaves them (#174). */
    if (token && PLACE_TOKEN.test(token) && this.startedOf(token)) this.freshen(token)
    /* What a session's permission question asks (`PermissionRequest`, from its own plugin, so a background run says it
       too): kept by session until its next hook says it went on, for its Inbox line (`activityRows`). Nothing is answered. */
    if (this.program.isId(session) && token && PLACE_TOKEN.test(token) && this.startedOf(token)) {
      if (event === 'PermissionRequest') {
        this.permissionAsks.delete(session)
        this.permissionAsks.set(session, waitingOf(payload) ?? {})
        while (this.permissionAsks.size > 256) this.permissionAsks.delete(this.permissionAsks.keys().next().value!)
        this.lastAsks.delete(session)
        this.lastAsks.set(session, this.permissionAsks.get(session)!)
        while (this.lastAsks.size > 256) this.lastAsks.delete(this.lastAsks.keys().next().value!)
        this.changed()
        return null
      }
      if (this.permissionAsks.delete(session)) this.changed()
    }
    const prompt = typeof payload === 'string' ? payload : undefined
    let addressed: string | null = null
    if (event === 'UserPromptSubmit' && prompt && token && this.program.isId(session)) {
      const project = this.decisionProject(token)
      if (project) {
        const result = markSession(project, session, entry => {
          addressed = entry.token === token ? chatDecision(entry, prompt, this.now()) : null
          return addressed !== null
        })
        if (!result.ok) {
          this.log(result.error)
          addressed = null
        } else if (addressed) this.recount(project)
      }
    }
    const notes = await context(
      { event, session, token },
      {
        program: this.program,
        startedOf: (one) => this.startedOf(one),
        current,
        host: async asked => {
          if (!current()) return null
          const answer = await this.askedHost(asked, current)
          if (!current()) return null
          if (answer?.messages && token) this.received(token, answer.messages)
          return answer
        },
        doorsOf: (one) => this.doorNamesOf(one),
        handedDoors: (one) => this.doorsHandedTo(one),
        holdsOf: (one) => this.skillsOf(one),
        toldFile: (one) => this.toldFileOf(one),
        told: (projectPath, assigned) => this.told(projectPath, assigned),
        log: this.log,
        later: (run, ms) => setTimeout(run, ms).unref?.(),
        keepGuards: (one, guards) => this.keepGuards(one, guards),
        keptGuards: (one) => this.keptGuards(one),
        workQueue: () => this.workQueue.fresh(),
        spacesTree: (project) => askHost('spaces.tree', {}, { module: ID, project }).then((asked) => (asked.ok ? asked.data.tree : null)),
        between: this.between,
      },
    )
    if (!current()) return null
    if (!addressed) return notes
    const additionalContext = [notes?.hookSpecificOutput.additionalContext, addressed].filter(Boolean).join('\n')
    return { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext } }
  }

  /**
   * Make the folders of the session behind a token new (`keepFresh`): its plugin and its kept folder, those that are
   * there. At most once in `KEEP_FRESH_EVERY` unless `now` says so. Without holding the hook up.
   */
  private freshen(token: string, now = false): void {
    const at = Date.now()
    const last = this.freshened.get(token)
    if (!now && last !== undefined && at - last < KEEP_FRESH_EVERY) return
    this.freshened.delete(token)
    this.freshened.set(token, at)
    while (this.freshened.size > 512) this.freshened.delete(this.freshened.keys().next().value!)
    const run = [...this.runs.values()].find((one) => one.what === 'session' && !one.ended && one.token === token)
    const dirs = new Set([run?.plugin, keptDirOf(token, this.options.configBase, this.host())].filter((dir): dir is string => Boolean(dir)))
    for (const dir of dirs) if (existsSync(dir)) void keepFresh(dir)
  }

  /**
   * Every `KEEP_FRESH_EVERY`: the folders of each session this process holds open made new, though it was quiet
   * (#174), then the kept folders nobody uses any more swept (`sweepKept`) — a session in use was just made new.
   */
  keepLive(): void {
    for (const run of this.runs.values()) if (run.what === 'session' && !run.ended && run.token) this.freshen(run.token, true)
    try {
      const swept = sweepKept(this.options.configBase)
      if (swept) this.log(`claude: removed ${swept} kept folder${swept === 1 ? '' : 's'} of conversations that are over`)
    } catch {
      /* Swept the next time. */
    }
  }

  /** A plugin can outlive a session change. Check its address even on a guard cache hit. */
  private hookMatches(session: string, token: string): boolean {
    if (this.isolatedToken(token)) return false
    const run = [...this.runs.values()].find(one => !one.ended && one.token === token)
    if (run && session !== (run.settled ?? run.id)) return false
    const project = run?.projectPath ?? this.startedOf(token)?.projectPath ?? placedKeys.get(token)
    if (!project) return true
    const read = readPlaces(project)
    if (!read.ok) return false
    const owner = byToken(read.value, token)
    const entry = read.value.sessions[session]
    return (!owner || owner.id === session) && (!entry?.token || entry.token === token) && !entry?.detached && !entry?.ignored
  }

  private keepGuards(token: string, guards: PlacedGuard[]): void {
    this.guards.keepGuards(token, guards)
  }

  /** The guards kept for a token's session: this process's, else those a process before it kept on disk (the kit's `keptGuards`). */
  private keptGuards(token: string): { at: number; guards: PlacedGuard[] } | null {
    return this.guards.keptGuards(token)
  }

  /**
   * A session's own hook (`POST /api/guard`, see `guard` in context.ts): what becomes of one call under the
   * guards of the modules placed on its kehikko (the kit's `guard`). Null: run it as written — and so on any error.
   */
  async guard(session: string, token: string | null, input: unknown, direct: boolean, posting?: PostingAsked): Promise<GuardAnswer | typeof CLEAR | null | 'unknown'> {
    const refused: GuardAnswer = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'This hook belongs to another conversation. Reopen the intended chat.' } }
    const run = token && [...this.runs.values()].find(one => one.token === token)
    if (token && !this.hookMatches(session, token)) return refused
    const said = await this.guards.guard(session, token, input, direct, posting)
    if ((run && run.ended) || (token && !this.hookMatches(session, token))) return refused
    /* Asked before a guarded tool runs. A refused one is over already; `unknown` is asked again. */
    if (said !== 'unknown') this.called(token, said && 'hookSpecificOutput' in said && 'permissionDecision' in said.hookSpecificOutput ? 'post' : 'pre')
    return said
  }

  /** Where what the conversation behind a token was last told is kept. */
  toldFileOf(token: string): string {
    return join(keptDirOf(token, this.options.configBase, this.host()), 'told.json')
  }

  /** What the conversation behind a token was last told (context.ts), in words; null when nothing is kept (the kit's `toldOf`). */
  toldOf(token: string): Said | null {
    return this.tokens.toldOf(token)
  }

  /** What a conversation of this project was last told, for the page's "What this conversation was told" (the kit's `toldFor`). */
  toldFor(projectPath: string | null, session: string): Said | null {
    return this.tokens.toldFor(projectPath, session)
  }

  /** The place a token's conversation belongs to, as the record says — what a Kehikot door is told (the kit's `placeOf`). */
  placeOf(token: string, projectPath: string | null): RecordedPlace | null {
    return this.isolatedToken(token) ? null : this.tokens.placeOf(token, projectPath)
  }

  /** What a restart of this module would end now, for the host's `HELD_PATH` (protocol 2.195.0): counts, nothing else. */
  restartEnds(): RestartEnds {
    return heldNow({ now: () => this.now(), runs: () => this.runs.values(), standing: (run) => this.standing(run), holds: (run) => Boolean(run.lined) })
  }

  /** What the host is answered about a token (`/api/kehikot/place`, the kit's `recordedPlace`). */
  async recordedPlace(token: string, projectPath: string | null, facts = false): Promise<RecordedPlaceResult> {
    if (this.isolatedToken(token)) return { ok: true, place: null }
    return this.tokens.recordedPlace(token, projectPath, facts)
  }

  /**
   * Whether a conversation no run here holds is running in the program now, as the program says it: its process in
   * the background or in a terminal of its own, followed to where the conversation is now (`headsOf`). Asked of the
   * program, not read from the watch's list (`unviewed`), which is kept only while a view or a page asks for it: after
   * a restart of this module, a conversation it started in the background goes on with nobody viewing it, and Kehikot
   * asks of it all the same (Jalez/kehikko#835). `false`: the program runs no process of it, so it ended. Null: the
   * program cannot say (not found, too old to list, or the asking failed).
   */
  private async runningNow(conversation: string, projectPath: string | null): Promise<{ working?: boolean } | false | null> {
    const running = await this.running()
    if (!running.known) return null
    const read = projectPath ? readPlaces(projectPath) : null
    const head = read?.ok && projectPath ? ((await this.headsOf(projectPath, read.value, running, () => false)).heads.get(conversation) ?? conversation) : conversation
    const { background, open } = this.others(running, head)
    const found = background ?? open
    if (!found || restedJob(found)) return false
    return found.state ? { working: found.state !== 'finished' } : {}
  }

  /**
   * Which doors a running session would be given now that it was not, and
   * which it has that its kehikko no longer holds — by name, for the line that
   * offers a restart. Null when it was given none, or the host does not answer.
   */
  async doorsChanged(id: string): Promise<{ added: string[]; removed: string[]; moved: string[] } | null> {
    const run = this.find(id)
    if (!run?.token || (!run.config && !run.kept)) return null
    /* Doors its process holds that are not on the starting host's stable address (protocol 2.95.0): rewritten under it by `repairKept`, or started that way. */
    const host = this.host()
    const moved = [...new Set([...(this.moved.get(run.token) ?? []), ...(host ? run.doors.filter((door) => !isStableDoor(door.url, host)).map((door) => door.name) : [])])]
    const kehikko = run.at?.kehikko && 'key' in run.at.kehikko ? run.at.kehikko.key : null
    const now = await (this.options.doors ?? hostDoors)({ projectPath: run.projectPath, projectId: run.projectId, token: run.token, kehikko }).catch(() => null)
    if (!now) return moved.length ? { added: [], removed: [], moved } : null
    const had = new Set(run.doors.map((door) => door.name))
    /* As a session would be given them now: with this module's own (`startPlace`). */
    const has = new Set((withOwnDoor(now, host, run.token) ?? now).map((door) => door.name))
    return { added: [...has].filter((name) => !had.has(name)), removed: [...had].filter((name) => !has.has(name)), moved }
  }

  /** Whether the project's other folders (folders.ts) are not the ones `run` was started with (the kit's `foldersChanged`). */
  foldersChanged(run: Run): boolean {
    return this.restarts.foldersChanged(run)
  }

  /** The person saved the project's settings: each running session is told whether its other folders changed (the kit's `settingsSaved`). */
  settingsSaved(projectPath: string): void {
    this.restarts.settingsSaved(projectPath)
  }

  // The attach pty can exit before the daemon answers stop. Keep the viewer open until
  // we know whether to request a resume. A second press cannot start a second stop.
  private readonly keyRestarts = new WeakMap<Run, Promise<true | string>>()

  async recoverKey(id: string, project: string, key: string): Promise<true | string> {
    const run = this.find(id)
    if (!run || this.keyRestarts.has(run)) return 'That conversation is unavailable or already restarting.'
    const pending = this.restartWithKey(run, id, project, key)
    this.keyRestarts.set(run, pending)
    try {
      return await pending
    } finally {
      this.keyRestarts.delete(run)
    }
  }

  /** Ticketed page action. Only a fresh launch receives credentials, never the attached process. */
  private async restartWithKey(run: Run, id: string, project: string, key: string): Promise<true | string> {
    const handle = run.joined?.handle
    const viewers = [...run.looking]
    const refused = 'Open the assigned background conversation here and wait until it is idle.'
    const current = () => !run.owned && !run.restarting && run.projectPath === project && run.key === key &&
      run.settled === id && run.joined?.session === id && run.joined.handle === handle &&
      viewers.some(viewer => run.looking.has(viewer)) && run.state !== 'working' && run.state !== 'needs-you' &&
      !this.permissionAsks.has(id) && !this.tailAsks.has(id)
    if (!handle || !current()) return refused
    const file = (await this.program.find()).file
    if (!file || !this.program.stop || !(await this.program.supports(file)).configures) return 'Claude Code cannot restart with conversation keys.'
    const running = await this.running(file)
    const read = readPlaces(project)
    if (!read.ok || !running.known || run.ended || this.find(id) !== run || !current()) return refused
    const target = recoveryTarget(read.value, project, key, id, handle, running.active)
    if (!target) return refused
    const before = JSON.stringify(read.value.sessions[id])
    try {
      if (!await this.program.stop(file, handle)) return 'Claude Code could not stop this background conversation.'
    } catch {
      return 'Claude Code could not stop this background conversation.'
    }
    const after = await this.program.active(file).catch(() => null)
    const latest = readPlaces(project)
    const live = this.find(id)
    if (!current() || (live && live !== run) || !after?.known || after.active.some(one => one.session === id || one.handle === handle) ||
        !latest.ok || JSON.stringify(latest.value.sessions[id]) !== before || homeOf(latest.value, id) !== key) {
      return 'The conversation changed. Reopen it to check its current state.'
    }
    const saved = markSession(project, id, entry => {
      if (target.folder) entry.folder = target.folder
      // Force fresh flags even if an old daemon config went missing.
      delete entry.background
      return true
    })
    if (!saved.ok) return saved.error
    run.restarting = true
    if (!run.ended) kill(run.pty)
    return true
  }

  /** End a session to be resumed, on a person's press and never while it is working (the kit's `restartIn`). A sentence when it is not done. */
  restartIn(id: string, why: 'moved' | 'doors' | 'folders' = 'moved'): true | string {
    return this.restarts.restartIn(id, why)
  }

  /**
   * What the program says is running, asked now. Not asked of a copy that
   * cannot answer, and that is said as what it is.
   */
  async running(asked?: string | null): Promise<Running> {
    const file = asked === undefined ? (await this.program.find()).file : asked
    if (!file) return { known: false, why: 'failed' }
    if (!(await this.program.supports(file)).lists) return { known: false, why: 'too-old' }
    /* One asking at a time (each is a process): whoever asks while one is under way is given its answer, which
       is being asked now. Nothing is kept once it has answered — the next asking is a new one. */
    const under = this.asking
    if (under && under.file === file) return under.answer
    const answer = this.program.active(file).catch((): Running => ({ known: false, why: 'failed' }))
    const asking = { file, answer }
    this.asking = asking
    void answer.finally(() => {
      if (this.asking === asking) this.asking = null
    })
    return answer
  }

  /** The `agents --json` under way, shared by everyone who asks before it answers (`running`). */
  private asking: { file: string; answer: Promise<Running> } | null = null

  /** Of what is running, the processes that hold this session and are not this module's own (the kit's `others`). */
  others(running: Running, session: string): { background: Active | null; open: Active | null } {
    return this.restarts.others(running, session)
  }

  /**
   * The conversation a recorded id is to be opened as (`Program.topOf`, the kit's rule): itself, or — for a
   * sub-agent's — the conversation that spawned it, which then takes its place wherever the record names it
   * (`follow`). `orphan` when that conversation is not on this computer.
   */
  private async topOf(projectPath: string, id: string): Promise<Top | Refusal | null> {
    const top = await this.program.topOf(projectPath, id).catch(() => null)
    if (!top || 'orphan' in top) {
      if (top) this.log(`claude: ${id} is a sub-agent's conversation and the one that spawned it is not on this computer — nothing was started`)
      return top
    }
    if (top.id === id) return top
    const known = (await this.program.sessions(projectPath, [top.id])).find((one) => one.id === top.id)
    const moved = follow(projectPath, id, top.id, { provenAlias: true, label: nameKept(known, this.givenTo(top.id)), lastActive: known?.lastActive })
    if (!moved.ok) return { code: CLOSED.refused, why: moved.error }
    this.log(`claude: ${id} is a sub-agent's conversation — opened as the one that spawned it, ${top.id}, which the record now names in its place`)
    return top
  }

  /**
   * Where the conversation recorded as `id` is now: `id` itself, or the
   * session Claude Code carried it on in (see `headOf`) — preferring one a
   * process is holding right now.
   */
  async head(projectPath: string, id: string, running?: Running): Promise<string> {
    const held = new Map((await this.program.sessions(projectPath, [id])).map((one) => [one.id, one]))
    const live = new Set<string>(running?.known ? running.active.map((one) => one.session) : [])
    for (const run of this.runs.values()) if (run.settled) live.add(run.settled)
    return headOf(id, held, live)
  }

  /** The terminal switched to a different conversation. Its plugin still carries the
   * original token. Retire this view without stopping the person's process or
   * handing either conversation to the other. The PTY exit releases the block. */
  private readonly isolated = new Map<Run, string>()

  private isolate(run: Run, other: string): void {
    if (run.ended) return
    this.isolated.set(run, other)
    run.ended = true
    run.idle?.()
    run.holding = null
    this.facts.ended(run.token)
    const viewers = [...run.viewers, ...run.joining.keys()]
    run.viewers.clear()
    run.joining.clear()
    run.looking.clear()
    for (const viewer of viewers) viewer.close(CLOSED.refused, 'Claude switched conversations. Reopen the intended chat after the switched terminal exits.')
    this.changed()
  }

  isolatedToken(token: string): boolean {
    for (const run of this.isolated.keys()) if (run.token === token) return true
    return false
  }

  private blockedSession(project: string, id: string): boolean {
    for (const [run, other] of this.isolated) {
      if (run.projectPath === project && (id === run.id || id === run.settled || id === other)) return true
    }
    return false
  }

  /** Only a verified continuation can take the previous chat's identity. */
  protected async moveTo(run: Run, now: string, running?: Running): Promise<void> {
    if (run.ended || now === (run.settled ?? run.id) || !this.program.isId(now)) return
    // Stop input, viewer output and token routing before looking up lineage.
    if (this.isolated.has(run)) {
      if (this.isolated.get(run) !== now) this.isolate(run, now)
      return
    }
    this.isolated.set(run, now)
    const was = run.settled ?? run.id
    const current = () => !run.ended && (run.settled ?? run.id) === was
    try {
      const known = await this.program.sessions(run.projectPath, [was, now])
      if (!current()) return
      const held = new Map(known.map(one => [one.id, one]))
      const live = new Set(running?.known ? running.active.map(one => one.session) : [])
      live.add(now)
      if (headOf(was, held, live) !== now || !run.settled || this.find(now)) return this.isolate(run, now)
      const next = held.get(now)
      const label = nameKept(next, this.givenTo(was))
      const moved = follow(run.projectPath, was, now, { label, lastActive: next?.lastActive })
      if (!moved.ok || (run.token && moved.value.sessions[now]?.token !== run.token)) {
        if (!moved.ok) this.log(`claude: ${moved.error}`)
        return this.isolate(run, now)
      }
      this.isolated.delete(run)
      run.settled = now
      if (run.joined) run.joined = { ...run.joined, session: now }
      this.learn(next)
      this.heardSaid(run, next)
      this.give(now, this.givenTo(was))
      run.label = label || run.label
      if (run.owned) this.markBackground(run.projectPath, now, run.folders ?? [])
      for (const viewer of run.viewers) viewer.say({ exists: true, session: now, label: run.label })
      void this.meter(run)
      this.changed()
    } catch (error) {
      if (current()) this.isolate(run, now)
      throw error
    }
  }

  private async start(projectPath: string, id: string, asked: Extract<Opening, { what: 'session' }>): Promise<Run | Refusal> {
    if (this.blockedSession(projectPath, id)) return { code: CLOSED.refused, why: 'The terminal switched conversations.' }
    const launch = (reservedToken?: string) => this.launchSession(projectPath, id, reservedToken, asked)
    if (asked.placeless) return launch()
    return this.launches.start(projectPath, placeKey(asked.place), id, asked.session, Boolean(asked.task), launch, {
      runs: this.runs, refused: CLOSED.refused, freshToken, read: readPlaces, change: changeAttachment,
    })
  }

  private async launchSession(projectPath: string, id: string, reservedToken: string | undefined, asked: Extract<Opening, { what: 'session' }>): Promise<Run | Refusal> {
    const found = await this.program.find()
    if (!found.file) return { code: CLOSED.missing, why: `${this.program.name} is not installed.` }
    /* The look at what a restart cut off goes first: it may be waking this very conversation. */
    await this.recovered(projectPath)

    const projectId = asked.projectId ?? (await projectIdAt(projectPath))
    const pending = asked.session ? this.readBackgroundHandoff(this.backgroundHandoffFile(projectPath, id)) : null
    if (pending === 'awaiting' || (pending && asked.unwatched)) return { code: CLOSED.refused, why: UNVERIFIED_BACKGROUND }
    const recovered = pending ? await this.reconcileBackground(found.file, projectPath, projectId, placeKey(asked.place), id, pending) : null
    if (recovered && 'code' in recovered) return recovered
    let settled = recovered?.session ?? await this.program.settled(projectPath, id, 0)
    if (asked.session && !settled) {
      return { code: CLOSED.refused, why: `${this.program.name} has no session by that id for this project on this computer.` }
    }
    /* And nothing about how many are running: see "There is no limit" at the top. */

    /* A session that exists may be running somewhere this module did not
       start it. Asked now, every time, and never remembered: see "A
       conversation that is already running somewhere else" at the top. */
    let uniqueJob = false
    let joined: Active | null = recovered?.active ?? null
    let copyOf: Active | null = null
    let unchecked: Run['unchecked'] = null
    if (settled && !recovered) {
      const running = await this.running(found.file)
      if (!running.known) unchecked = running.why
      /* The conversation may have been carried on under another id since this one was recorded
         (Claude Code resumes under a new id). Opening the old id would start yet another copy of
         an old point in it, beside the process that has the conversation now. */
      const head = await this.head(projectPath, settled, running)
      if (head !== settled) {
        this.log(`claude: ${settled} was carried on as ${head} — opening that, and the record follows it`)
        const moved = follow(projectPath, settled, head)
        if (!moved.ok) return { code: CLOSED.refused, why: moved.error }
        settled = head
      }
      const { background, open } = this.others(running, settled)
      if (background) {
        joined = background
        uniqueJob = running.known && running.active.filter(one => one.session === settled || one.handle === background.handle).length === 1
      } else if (open && asked.copy) copyOf = open
      else if (open) {
        this.log(`claude: ${settled} is open in another ${this.program.name} process (${open.called || 'unknown kind'}, pid ${open.pid ?? '?'}) — nothing was started, and the page asks`)
        return { code: CLOSED.elsewhere, why: 'open in another process; nothing was started', elsewhere: elsewhereOf(open) }
      }
    }

    /* Where it runs (protocol 2.117.0, the kit's `serve/folder`): a new one in the folder it was sent, a recorded one in
       the folder it was started in, checked again — or nothing runs at all, and the person is told why. A view of one
       running already runs where it was started. */
    const checked: RunFolder = joined
      ? { ok: true, cwd: this.folderFor(projectPath, settled!) ?? projectPath, env: {}, folder: this.folderFor(projectPath, settled!) }
      : settled
        ? resumeFolder(projectPath, this.folderFor(projectPath, settled), checkFolder(projectPath))
        : startFolder(projectPath, asked.folder, checkFolder(projectPath))
    if (!checked.ok) {
      this.log(`claude: ${settled ?? 'a new conversation'} was not run — ${checked.why}`)
      return { code: CLOSED.refused, why: checked.why }
    }
    const where = checked

    /* Run it in the BACKGROUND (see "The background" in program.ts): what this pty holds is then
       only a view, and the conversation outlives it, this module's process and the app. A copy
       that cannot, a folder not yet trusted, a copy a person asked for beside another process, or
       an asking that failed (one may be running elsewhere): in this terminal, as before. */
    const able = await this.program.supports(found.file)
    let owned = recovered !== null
    let kept: string | null = recovered?.kept ?? null
    let woken: { token: string; doors: SessionDoor[]; folders: string[] } | null = recovered
    if (joined && settled && !recovered) {
      const read = readPlaces(projectPath)
      const entry = read.ok && Object.hasOwn(read.value.sessions, settled) ? read.value.sessions[settled] : undefined
      // A saved config alone cannot identify a replacement daemon job.
      const cwd = projectRoot(joined.cwd)
      owned = Boolean(uniqueJob && entry?.background && cwd.ok && cwd.value === (entry.folder || projectPath))
      /* Attached to again after a restart: its token, the doors its kept file gave it, for "Restart to load …", and the folders its saved options hold. */
      const token = owned ? entry?.token : null
      if (token) {
        kept = keptDirOf(token, this.options.configBase, this.host())
        const savedDoors = keptDoors(kept)
        if (retainedKey(token, savedDoors)) woken = { token, doors: savedDoors, folders: entry?.folders ?? [] }
      }
      if (!woken) {
        owned = false
        kept = null
      }
    }
    /* Started now, and not one that is running already: it was given its folders when it was started. */
    const refused = joined ? [] : readRefusedFolders(projectPath)
    /* Protocol 2.126.0: a conversation that only reads is held to it on every start and resume, or not run at all. */
    const prepare = asked.prepare === true || readsOnly(projectPath, settled)
    if (prepare && !joined && !able.reads) return { code: CLOSED.failed, why: `This ${this.program.name} cannot be held to reading (it has no plan mode or no --disallowedTools), so the conversation that only reads was not run. Update ${this.program.name}.` }
    /* A conversation Kehikot started for a space runs in the person's mode for those, at every start and resume; never
       one the person opened, and never one that only reads (`readOnly` wins). */
    const permits = !joined && !prepare && (asked.task === true || startedForSpace(projectPath, settled)) ? this.spaceRunFlags(projectPath, able) : []
    let lined = false
    if (!joined && !copyOf && !unchecked && able.backgrounds && able.lists) {
      const woke = await this.launch(found.file, able, projectPath, projectId, settled, asked.place, asked.line, prepare, where, permits, reservedToken)
      if (woke.ok) {
        lined = Boolean(asked.line)
        joined = woke.active
        owned = true
        kept = woke.kept
        woken = { token: woke.token, doors: woke.doors, folders: woke.folders }
        if (settled) settled = woke.session
        else id = woke.session
      } else if (woke.handoffFailed) {
        // The background process already started. Never launch another copy after a refused handoff.
        return { code: CLOSED.refused, why: woke.why }
      } else if (woke.unsure && asked.line && !settled) {
        /* It may be running there with the brief: started here too, the work would be done twice. */
        return { code: CLOSED.failed, why: `${this.program.name} did not say whether it took the task (${woke.why.replace(/\.$/, '')}). Look among this project's Claude conversations before starting it again.` }
      } else {
        this.log(`claude: ${settled ?? 'a new conversation'} could not be run in the background (${woke.why}) — opened in this terminal instead, where it ends with this module`)
        this.backgroundRefused.set(projectPath, woke.why)
      }
    }

    /* Asked to report only when this copy can take the asking and there is
       somewhere to report to. Otherwise the command is the two words it
       always was, and the session has no state. A view of a background
       session is never asked to report: its process was started elsewhere,
       and what it is doing is asked of the program instead (`watch`). */
    const port = this.port()
    const tells = !joined && port !== null && (await this.program.supports(found.file)).tells
    const secret = tells ? randomBytes(24).toString('hex') : null
    const name = (await this.program.supports(found.file)).names ? placeName(projectPath, asked.place) : ''
    /* The conversation's place, on every Kehikot door it is given (see `doorConfig.ts`). A copy
       that cannot take `--mcp-config` — or no host answering — starts exactly as before. */
    let token: string | null = null
    let doors: SessionDoor[] = []
    let config: string | null = null
    let kehikkoSkills: KehikkoSkill[] | null = null
    if (!joined && (await this.program.supports(found.file)).configures) {
      token = (settled ? tokenFor(projectPath, settled, freshToken) : reservedToken) ?? freshToken()
      this.issue(token, { projectPath, projectId, place: asked.place, ...(asked.placeless && !settled ? { placeless: true as const } : {}) })
      const kehikko = asked.place.kehikko && 'key' in asked.place.kehikko ? asked.place.kehikko.key : null
      const started = await this.startPlace({ projectPath, projectId, token, kehikko })
      const got = started.doors
      kehikkoSkills = started.kehikkoSkills
      if (got?.length) {
        try {
          config = await writeConfig(got, this.options.configBase)
          doors = got
        } catch (error) {
          this.log(`claude: the session's doors could not be written — ${error instanceof Error ? error.message : String(error)}`)
        }
      } else {
        this.log('claude: no host gave this session its doors; it starts with the agent’s own configuration')
      }
    }
    /* The skills of every module on the kehikko, for this one process: one folder, removed with it. */
    const plugin =
      !joined && (await this.program.supports(found.file)).plugins
        ? await sessionPlugin(doors, { base: this.options.configBase, fetch: this.options.fetch, log: this.log, token, kehikkoSkills, unguarded: unguardedHook(await this.workQueue.fresh()) })
        : null
    /* Its own status line, which also says its context here (statusline.sh): only beside its plugin, which holds the script and the token. */
    const status = !joined && plugin && token && able.tells ? await this.statusLineFor(projectPath, plugin) : null
    /* The folders beside the project the person gave this project's sessions (folders.ts): read as the project is, without asking file by file. */
    const folders = joined ? [] : extraFolders(readSettings(projectPath).folders, projectPath)
    /* A new conversation's first prompt (a task's brief). One resumed here is typed into at its prompt instead (`resumeFor`). */
    const line = joined || settled ? undefined : asked.line
    if (line) lined = true
    const args = joined
      ? this.program.attach(joined.handle!)
      : [
          ...(settled ? this.program.resume(settled, name || undefined) : this.program.fresh(id, name || undefined, line)),
          /* Protocol 2.126.0: held to reading, before the flags that take every word after them. */
          ...(prepare && this.program.readOnly ? this.program.readOnly() : []),
          ...permits,
          ...(tells ? this.program.reports(tellLine, status ?? {}) : status && this.program.settingsArgs ? this.program.settingsArgs(status) : []),
          ...folderFlags(folders),
          /* The project's model setting (the kit's settings shape): none for the person's own default. */
          ...modelFlags(readSettings(projectPath).model),
          /* Every module's skills, for this one process: nothing is written into the person's config. */
          ...(plugin ? ['--plugin-dir', plugin] : []),
          /* Last: the flag takes every word after it until the next flag. */
          ...(config ? ['--mcp-config', config] : []),
        ]
    /* What its record says of it now; before the pty, which is listened to from the moment it exists. */
    const recordedId = settled
    const known = recordedId ? (await this.program.sessions(projectPath, [recordedId])).find((one) => one.id === recordedId) : undefined
    let pty: Pty
    let screen: Screen
    try {
      screen = await this.options.screen(asked.cols, asked.rows)
      pty = await this.options.spawn(found.file, args, {
        cwd: where.cwd,
        cols: asked.cols,
        rows: asked.rows,
        env: {
          ...this.program.environment(),
          /* Git kept in the folder it runs in (`serve/folder`): nothing for one in the project. */
          ...where.env,
          TERM,
          /* The secret travels here and nowhere else: not in `args`, which any
             process on the machine can list, and not in a file. */
          ...(secret ? { [TELL_ENV.port]: String(port), [TELL_ENV.secret]: secret, [TELL_ENV.session]: id } : {}),
        },
      })
    } catch (error) {
      removeConfig(config)
      removePlugin(plugin)
      const why = error instanceof Error ? error.message : String(error)
      this.log(`claude: could not start ${found.file} in ${projectPath} — ${why}`)
      return { code: CLOSED.failed, why: `${this.program.name} could not be started on this machine.` }
    }

    const run: Run = {
      ...this.lifecycle.session(pty, screen),
      id,
      settled,
      startedBy: settled ? undefined : asked.task ? 'space' : asked.unwatched ? undefined : 'person',
      projectPath,
      cwd: where.cwd,
      folder: where.folder,
      projectId,
      place: asked.place,
      at: asked.place,
      key: placeKey(asked.place),
      refused: null,
      sentBack: false,
      secret,
      crons: 0,
      joined,
      copyOf,
      unchecked,
      ...(lined ? { lined: true as const } : {}),
      token: woken?.token ?? token,
      doors: woken?.doors ?? doors,
      ...((woken?.folders ?? folders).length ? { folders: woken?.folders ?? folders } : {}),
      ...(refused.length ? { leftOut: refused } : {}),
      config,
      plugin,
      owned,
      kept,
      status: joined?.status ?? null,
      idleAt: joined?.status === 'idle' ? this.now() : 0,
      ...(asked.placeless && !settled ? { placeless: true as const } : {}),
    }
    this.runs.set(id, run)
    if (settled) {
      const recorded = readPlaces(projectPath)
      if (recorded.ok && Object.hasOwn(recorded.value.sessions, settled) && recorded.value.sessions[settled]!.turned) run.turned = true
      this.learn(known)
      this.heardSaid(run, known)
    }
    /* A view of it now says it: the row listed for it while nobody had one goes. */
    if (settled && this.unviewed.delete(settled)) this.changed()
    /* What the program said the background session is doing when it was asked, a moment ago; asked again on a clock from here (`watch`). */
    const doing = stateOf(joined)
    const live = doing ? liveState(null, { said: doing, turned: hadTurn(run), looking: run.looking.size > 0, looked: doing === 'needs-you' && this.lookedAt(projectPath, settled) }) : null
    if (doing && live) {
      run.state = doing
      /* The same state the background sweep listed it in, since the same time: the view changes who says it, not what. */
      run.stateSince = this.entered(projectPath, settled, doing)
      run.turned = live.turned
      run.seen = live.seen
      this.markWorking(projectPath, settled, doing, false)
      if (run.looking.size > 0) this.keepLooked(run)
    }
    this.keepWatching()
    this.log(`claude: ${found.file} ${args.slice(0, 2).join(' ')}${tells ? ', asked to report' : ''} in ${projectPath} (pid ${pty.pid})`)
    if (joined && owned) this.log(`claude: ${settled ?? id} runs in the background as ${joined.handle} — this terminal is a view of it, and it outlives this module`)
    else if (joined) this.log(`claude: ${settled} is running in the background (pid ${joined.pid ?? '?'}) — attached to it, and no second process was started`)
    if (copyOf) this.log(`claude: ${settled} is open in another process (pid ${copyOf.pid ?? '?'}) and a person chose to open a copy here`)
    if (unchecked) {
      this.log(`claude: ${settled} was resumed without asking whether it is running elsewhere — ${unchecked === 'too-old' ? 'this copy has no `agents --json` or no `attach`' : 'the asking failed'}`)
      /* Said where the person is looking, before anything the program prints. */
      run.screen.write(uncheckedLine(this.program.name, unchecked))
    }
    if (refused.length) {
      this.log(`claude: ${settled ?? id} was started without folders on its project's list — ${refused.join(' ')}`)
      run.screen.write(refusedLine(refused))
    }
    if (settled) this.remember(run, asked.place)
    this.follow(run)
    return run
  }

  /**
   * Record that this run's session belongs to a place — if the session exists.
   * One that does not yet is recorded by `settle` when it does.
   */
  private remember(run: Run, place: NamedPlace): void {
    run.at = place
    this.changed()
    if (!run.settled) return
    /* Opened here: listed here, and the last opened here. It does not become this place's — that
       is a person's say ("Make this the kehikko's own") — unless it belonged nowhere, when a person
       picking it at this place is the say. */
    const read = readPlaces(run.projectPath)
    /* Disconnected by a person: opening it again is not their say. It stays off every place until
       somebody assigns it (Connect, /kehikot-here). */
    const detached = read.ok && isDetached(read.value, run.settled)
    /* A task started with no place is listed at the root, never filed there by being opened (Jalez/kehikko#827). */
    const placeless = read.ok && isPlaceless(read.value, run.settled) && spaceOf(place).length === 0
    const homeless = read.ok && !homeOf(read.value, run.settled) && !placeless
    const written = detached
      ? read
      : homeless
        ? assign(run.projectPath, place, run.settled, { label: run.label, lastActive: this.now() })
        : attach(run.projectPath, place, run.settled, { label: run.label, lastActive: this.now() })
    if (!written.ok) this.log(`claude: ${written.error}`)
    /* Its token kept with it: a conversation the record did not hold when it was run in the background
       was given a fresh one, and its saved options name the folder kept under THAT token. Woken
       later without it, the next start would write another folder and leave the named one stale. */
    if (written.ok && run.token && run.owned) tokenFor(run.projectPath, run.settled, () => run.token!)
    if (run.owned) this.markBackground(run.projectPath, run.settled, run.folders ?? [])
  }

  private follow(run: Run): void {
    // Lifecycle chooses the viewer close code immediately on exit. A daemon can
    // close its attachment before stop resolves and sets run.restarting.
    if (run.joined) {
      const terminal = run.pty
      run.pty = {
        pid: terminal.pid,
        write: data => terminal.write(data),
        resize: (cols, rows) => terminal.resize(cols, rows),
        kill: () => terminal.kill(),
        onData: heard => terminal.onData(heard),
        onExit: heard => terminal.onExit(exit => {
          const pending = this.keyRestarts.get(run)
          if (pending) void pending.then(() => heard(exit), () => heard(exit))
          else heard(exit)
        }),
      }
    }
    this.lifecycle.follow(run)
  }

  /** The titles conversations have of their own, beside the name they were given: for the Inbox (`inboxLabel`), the newest few thousand. */
  private readonly ownTitles = new Map<string, string>()
  /** Which of those are titles; the rest are the first thing said in the conversation, until it has one. */
  private readonly titled = new Set<string>()
  /** The branch each conversation was last on, for one with neither (`saidName`). */
  private readonly branches = new Map<string, string>()

  learnTitle(id: string, title: string): void {
    if (!title) return
    this.titled.add(id)
    this.callIt(id, title)
  }

  /** Those Kehikot gave, when it started the conversation: nothing the conversation's own record says takes their place. */
  private readonly given = new Set<string>()

  /** A conversation started with a title (`startTask`, or read back from the record) is called by it. */
  private give(id: string, title: string | undefined): void {
    const said = title?.replace(/\s+/g, ' ').trim()
    if (!said) return
    this.given.delete(id)
    this.callIt(id, said)
    this.given.add(id)
    this.titled.add(id)
  }

  /** What a conversation's record says it is called: its title, else the first thing said in it, and its branch. A title known is never unlearned. */
  private learn(known: Recorded | undefined): void {
    if (!known) return
    const branch = known.branches?.at(-1)
    if (branch) {
      this.branches.delete(known.id)
      this.branches.set(known.id, branch)
      while (this.branches.size > 4096) this.branches.delete(this.branches.keys().next().value!)
    }
    if (known.title) this.learnTitle(known.id, known.title)
    else if (known.firstPrompt && !this.ownTitles.has(known.id)) this.callIt(known.id, known.firstPrompt)
  }

  /** The title a conversation was started with, where it was. */
  private givenTo(id: string): string | undefined {
    return this.given.has(id) ? this.ownTitles.get(id) : undefined
  }

  private callIt(id: string, words: string): void {
    if (this.given.has(id) || this.ownTitles.get(id) === words) return
    this.ownTitles.delete(id)
    this.ownTitles.set(id, words)
    while (this.ownTitles.size > 4096) {
      const oldest = this.ownTitles.keys().next().value!
      this.ownTitles.delete(oldest)
      this.titled.delete(oldest)
      this.given.delete(oldest)
    }
    this.changed()
  }

  /** Whether anything has been said in the conversation a run holds, as its record says now (`unsaid`). */
  private heardSaid(run: Run, known: Recorded | undefined): void {
    run.unsaidAt = this.now()
    run.unsaid = known?.firstPrompt !== undefined && !spoken(known, run.projectPath)
  }

  /** Ask the program whether this session exists yet, and what it is called; record what it says. */
  async settle(run: Run): Promise<void> {
    if (run.what !== 'session' || this.isolated.has(run)) return
    if (!run.settled) {
      run.settled = await this.program.settled(run.projectPath, run.id, run.startedAt)
      if (!run.settled) return
      for (const viewer of run.viewers) viewer.say({ exists: true, session: run.settled })
    }
    run.asked += 1
    const known = (await this.program.sessions(run.projectPath, [run.settled])).find((one) => one.id === run.settled)
    if (this.isolated.has(run)) return
    this.learn(known)
    const label = nameKept(known, this.givenTo(run.settled))
    this.heardSaid(run, known)
    if (run.place) {
      /* Started here: it belongs here from its first moment, with its token. Said in the log as the
         hook says it (`autoFile`), so whichever of the two files it, the log shows it was filed. */
      const before = readPlaces(run.projectPath)
      const homeless = before.ok && !homeOf(before.value, run.settled) && !isDetached(before.value, run.settled)
      const hadOwn = before.ok && Boolean(ownOf(before.value, placeKey(run.place)))
      const written = born(run.projectPath, run.place, run.settled, run.token, { handle: run.id, label, lastActive: known?.lastActive, ...(run.placeless || (before.ok && isPlaceless(before.value, run.settled)) ? { placeless: true } : {}) })
      if (!written.ok) this.log(`claude: ${written.error}`)
      else if (homeless) this.log(`claude: ${run.settled} filed under the place it was started at${hadOwn ? '' : ', as its kehikko’s own (it had none)'} — no /kehikot-here needed`)
      if (run.startedBy) markSession(run.projectPath, run.settled, entry => {
        if (entry.startedBy) return false
        entry.startedBy = run.startedBy
        return true
      })
      run.place = null
      if (run.owned) this.markBackground(run.projectPath, run.settled, run.folders ?? [])
      if (run.state) this.markWorking(run.projectPath, run.settled, run.state, !run.joined)
    } else {
      note(run.projectPath, run.settled, { label, lastActive: known?.lastActive })
    }
    /* Asked before the record held it. */
    this.fileQuestions(run)
    if (label && label !== run.label) {
      run.label = label
      for (const viewer of run.viewers) viewer.say({ label, session: run.settled })
      this.changed()
    }
  }

  /** Put a viewer on a run: the screen as it stands, then everything after (the kit's `attach`). */
  attach(run: Run, viewer: Viewer, cols: number, rows: number, how: 'new' | 'resumed' | 'attached' | 'background' | 'copy' | 'install', watched = true): void {
    if (run.ended || this.isolated.has(run)) return viewer.close(CLOSED.refused, 'This terminal is no longer attached.')
    this.viewed.attach(run, viewer, cols, rows, how, watched)
  }

  /**
   * The session's agent says what it finished (`tell_finished` at this module's door): `event` one
   * of the manifest's, `label` a few words. Believed only from the conversation's own place token,
   * which only its own doors carry — its agent and that agent's subagents. Waits for the turn to
   * end, or for a subagent that was running when it was said to; a sentence for the agent says
   * which. Null when the token is no running session's.
   */
  tellFinished(token: string, kind: string, label: string, choices?: string[]): string | null {
    if (!PLACE_TOKEN.test(token) || !(TURN_KINDS as readonly string[]).includes(kind)) return null
    const run = [...this.runs.values()].find((one) => one.what === 'session' && !one.ended && one.token === token)
    if (!run) return null
    /* A decision's question is shown whole (protocol 2.55.0: up to the item's question limit, said by `readTellFinished`). */
    const words = label.replace(/\s+/g, ' ').trim().slice(0, kind === 'needs-decision' ? 1000 : 120)
    if (run.secret === null) return tellUnheard(this.reports, (session, end) => this.askDecision(session, end), run, token, kind as TurnKind, words, choices)
    run.told = { event: kind, choices, label: words || (kind === RESEARCH_COMPLETE_EVENT ? run.label || 'Research' : ''), at: this.now() }
    /* It reached its door: whatever held its wakes has changed (#794). */
    this.wakeHeld.delete(run.id)
    const told = { kind: kind as TurnKind, label: run.told.label, choices: run.told.choices }
    if (kind === RESEARCH_COMPLETE_EVENT && run.agents.size) return 'Noted. The person is told “Research complete” when this turn ends, or when the subagent saying this finishes.'
    const way = this.answerWay(token, run.projectPath, run.settled ?? run.id)
    return kind === DECISION_EVENT && way !== 'typed' ? decisionReply(told.label, 'turn-end', way) : toldReply(told, true)
  }

  /** Whether a page in Kehikot passes this project's list on to the Inbox now. One that begins later is handed it as it stands (`subscribe`). */
  private shownIn(projectPath: string): boolean {
    return [...this.followers].some((one) => one.notices && one.activity !== undefined && (one.project ?? projectPath) === projectPath)
  }

  /** How an answer from the Inbox gets back to the conversation `token` is, by what delivery does with it (`deliverySessions`, `resumeFor`). */
  private answerWay(token: string, projectPath: string, id: string): AnswerWay {
    /* The host reads a session's messages by its place: none, and nothing is ever delivered. */
    if (!this.placeOf(token, projectPath)) return 'unreachable'
    const wake = readSettings(projectPath).wakeOnMessages
    const run = this.runOf(id)
    let here = false
    if (run) here = run.token !== null && (run.joined === null || run.owned)
    else {
      const read = readPlaces(projectPath)
      /* One this module runs in the background is opened here for a message, and typed into (`resumeFor`). */
      here = read.ok && Boolean(read.value.sessions[id]?.background)
    }
    if (!here) return wake ? 'elsewhere' : 'elsewhere-waits'
    if (!wake) return 'waits'
    return run?.copyOf ? 'copy' : 'typed'
  }

  private readonly reports = {
    projects: this.projects, toldAdopted: this.toldAdopted,
    now: () => this.now(), know: this.know.bind(this), changed: () => this.changed(),
    keepDecision: this.keepDecision.bind(this), answerWay: this.answerWay.bind(this),
    activity: this.activity.bind(this), shownIn: this.shownIn.bind(this),
    ownTitles: this.ownTitles, branches: this.branches,
  }

  /**
   * `tell_finished` from a conversation placed with this module after it started (protocol 2.99.0): it
   * has no token on its door's URL, so it gives its key (`placeToken`), and no run here holds it. Its
   * record is found by the key, and how its turn ended is its own Inbox line, as a run's would be.
   * Null for a key no record of a known project holds.
   */
  tellAdopted(token: string, kind: string, label: string, choices?: string[]): string | null {
    return tellAdopted(this.reports, token, kind, label, choices)
  }

  tellVouched(token: string, kind: string, label: string, place: Pick<DoorPlace, 'project' | 'conversation' | 'address'>, choices?: string[]): string | null {
    return tellVouched(this.reports, token, kind, label, place, choices)
  }

  /** What is known of a key nothing was told for, for the log: never the key. */
  toldNothing(token: string | null, vouched: 'no' | 'another module’s' | 'this module’s'): void {
    this.log(`claude: tell_finished was refused — ${token ? 'a key came' : 'no key came'}; ${this.projects.size} project${this.projects.size === 1 ? '' : 's'} searched; no run or record held it; the host knew it: ${vouched}`)
  }

  /** A subagent finished: an item when it was research, or said so while it ran (research.ts). */
  private async subagentDone(run: Run, agent: string, agentType: string | null): Promise<void> {
    const started = run.agents.get(agent)
    run.agents.delete(agent)
    /* Only research is a subagent's own item; a decision or a done is about the session's turn, and waits for it. */
    const told = run.told && run.told.event === RESEARCH_COMPLETE_EVENT && started !== undefined && run.told.at >= started ? run.told : null
    if (told) run.told = null
    let found: { event: string; label: string } | null = told ? { event: told.event, label: told.label } : null
    if (!found) {
      const session = run.settled ?? run.id
      const meta = await (this.options.subagentOf ?? defaultSubagentOf)(run.projectPath, session, agent).catch(() => null)
      if (meta && isResearch({ agentType: meta.agentType ?? agentType, description: meta.description })) {
        found = { event: 'research-complete', label: meta.description ?? '' }
      }
    }
    /* Nothing to say, or the person has the session on screen and saw it finish. */
    if (!found || run.ended || run.looking.size > 0) return
    run.found = [...run.found.filter((one) => one.agent !== agent), { agent, ...found, at: this.now() }].slice(-FOUND_MOST)
    this.changed()
  }

  /**
   * The program in a session reported something (see "Told, not read").
   *
   * `session` is the id the pty was started on and `secret` what the report
   * carried. False for anything that is not a running session's own report;
   * the caller answers every such thing the same way, so that what is running
   * cannot be learned by asking.
   */
  heard(
    session: string,
    secret: string | null,
    event: string,
    background: number | null = null,
    agent: { id: string; type: string | null } | null = null,
    more: { crons?: number | null; again?: boolean; payload?: unknown } = {},
  ): boolean | 'send-back' {
    const run = this.runs.get(session)
    if (!run || run.what !== 'session' || run.ended || this.isolated.has(run) || !run.secret || !sameTicket(secret, run.secret)) return false
    /* A failed call reaches no context hook, and a turn's end closes a call nobody said the end of (toolCalls.ts). */
    if (run.token && event === 'PostToolUseFailure') this.calls.note(run.token, 'post')
    if (run.token && event === 'Stop') this.calls.turnOver(run.token)
    /* A subagent started or finished (research.ts): nothing about the session's own state. */
    if (event === 'SubagentStart' || event === 'SubagentStop') {
      if (!agent || !AGENT_ID.test(agent.id)) return true
      if (event === 'SubagentStart') {
        run.agents.set(agent.id, this.now())
        /* Bounded: a subagent whose stop was never heard is forgotten with the oldest. */
        if (run.agents.size > 64) run.agents.delete(run.agents.keys().next().value!)
      } else void this.subagentDone(run, agent.id, agent.type && AGENT_TYPE.test(agent.type) ? agent.type : null)
      return true
    }
    /* Auto mode's permission check refused an action (`PermissionDenied`, protocol 2.55.0): the
       specific ask, as an item of its own until the person answers. Nothing of the session's state. */
    if (event === 'PermissionDenied') {
      /* A payload too large to pass, or not one: still a refusal, said without its words. */
      const refusal = refusalOf(more.payload) ?? { tool: 'an action', action: '', reason: '' }
      run.refused = { ...refusal, at: this.now() }
      this.changed()
      this.notice(run, 'needs-you', clip(`Action refused: ${refusalWords(refusal).label}`, ACTIVITY_LABEL))
      return true
    }
    /* A permission question on screen (`PermissionRequest`): what it waits for, in the program's own words — the tool
       and its command, or the question the question tool asks (`waitingOf`). Its state is the signal's, below. */
    if (event === 'PermissionRequest') run.waiting = waitingOf(more.payload)
    /* A new prompt: what the last turn was tagged with, or was about to be, is over. A refusal or a
       decision it was waiting on is not: a background task's notice or a typed-in report is a prompt
       too. Only an addressed reply answers it. */
    if (event === 'UserPromptSubmit') {
      run.told = null
      run.sentBack = false
      if (run.turnEnd) {
        run.turnEnd = null
        this.changed()
      }
    }
    const count = (said: number | null | undefined): number => (typeof said === 'number' && Number.isSafeInteger(said) && said > 0 ? Math.min(said, 999) : 0)
    /* The turn ended: how, by THE RULE (protocol 2.55.0) — what its agent declared, an action refused,
       something set up to wake it (background tasks, scheduled wake-ups), or else a stall. */
    if (event === 'Stop') {
      const waking = count(background) + count(more.crons)
      const told = run.told && (TURN_KINDS as readonly string[]).includes(run.told.event) ? { kind: run.told.event as TurnKind, label: run.told.label, choices: run.told.choices } : null
      const end = turnEnd({ told, waking, refused: run.refused, folder: run.cwd || run.projectPath })
      /* A stall, and the person asked for one to be sent back: once a prompt, and never when the program
         says this turn already went on because of a stop hook. The turn goes on; nothing else changes. */
      if (end.event === STALLED_EVENT && !more.again && !run.sentBack && readSettings(run.projectPath).remindTurnEnd) {
        run.sentBack = true
        this.log(`claude: ${run.settled ?? run.id} stopped without finishing, asking or setting up a wake — sent back once`)
        return 'send-back'
      }
      run.turnEnd = end
      /* Woken by a message and stalled at once: no more wakes for messages until something changes (`wakeHeld`, #794). */
      const woke = this.wokeFor.get(run.id)
      this.wokeFor.delete(run.id)
      if (woke !== undefined && end.event === STALLED_EVENT && !this.wakeHeld.has(run.id)) {
        this.wakeHeld.set(run.id, this.now())
        this.log(`claude: ${run.settled ?? run.id} was woken by a message and stopped without finishing — not woken by messages again until the person is in it or it reaches its door`)
      }
      if (end.event === DECISION_EVENT) this.askDecision(run, end)
      run.told = null
      this.recordTurn(run, end)
    }
    const state = this.program.signal(event)
    /* The counts of background tasks still running and scheduled wake-ups, which only a turn's end
       carries (`Stop`): whole numbers the hook script counted, bounded here again. Any other report
       leaves them as they were. */
    if (event === 'Stop' && state) {
      run.background = count(background)
      run.crons = count(more.crons)
    }
    if (state) this.become(run, state)
    return true
  }

  /**
   * A session's state changed. Said to everything following, and — when it
   * came to need the person or finished while nobody had it on screen —
   * raised as a notice, once.
   *
   * "Once" is per change: a second report of the same state is not a change.
   * Nothing is raised about a session somebody is looking at — they saw it —
   * and a session that has spent its ration (`NOTICES_AT_ONCE`) waits.
   */
  /**
   * What a listed background job is doing (`stateOf`), with `blocked` read against its transcript's end
   * (`blocked.ts`): a turn that ended is finished, a tool waiting to run is a permission (or the question tool)
   * the person answers, said in its words (`tailAsks`); anything else stays as the program said it. A job whose own
   * dialog is up (`status: waiting`) is never finished, whatever its transcript ends on: a subagent asked. The
   * transcript's tail is read only while the job is blocked, and again only when it has grown.
   */
  private async blockedState(projectPath: string, session: string, listed: Active | null | undefined): Promise<State | null> {
    const state = stateOf(listed)
    if (state !== 'needs-you') {
      this.tailAsks.delete(session)
      this.tails.delete(session)
      return state
    }
    const verdict = await this.tailOf(projectPath, session)
    /* Its dialog is on screen now, whoever asked: a subagent's prompt leaves the conversation's own transcript at a turn that ended. */
    const open = listed?.status === 'waiting'
    if (listed?.status === 'idle') {
      /* At its prompt, no dialog: a question answered or denied is not said of what it is blocked on next. */
      this.lastAsks.delete(session)
      if (this.permissionAsks.delete(session)) this.changed()
    }
    if (verdict.kind === 'pending') {
      this.tailAsks.delete(session)
      this.tailAsks.set(session, waitingOf(verdict.asked) ?? {})
      while (this.tailAsks.size > 256) this.tailAsks.delete(this.tailAsks.keys().next().value!)
      return state
    }
    const last = open ? this.lastAsks.get(session) : undefined
    if (last) this.tailAsks.set(session, last)
    else this.tailAsks.delete(session)
    return verdict.kind === 'ended' && !open ? 'finished' : state
  }

  private async tailOf(projectPath: string, session: string): Promise<Verdict> {
    const file = await recordFile(this.folderFor(projectPath, session) ?? projectPath, session).catch(() => null)
    if (!file) return { kind: 'unknown' }
    let key: string
    try {
      const at = await stat(file)
      key = `${file}\u0000${at.size}\u0000${at.mtimeMs}`
    } catch {
      return { kind: 'unknown' }
    }
    const kept = this.tails.get(session)
    if (kept?.key === key) return kept.verdict
    const verdict = tailVerdict(await tailOfFile(file, BLOCKED_TAIL))
    this.tails.delete(session)
    this.tails.set(session, { key, verdict })
    while (this.tails.size > 256) this.tails.delete(this.tails.keys().next().value!)
    return verdict
  }

  /** What the kit's viewers need of this module: its runs, its record and its clock, and the rest of what stays here. */
  private viewersPort(): ViewersPort<Run, Places, Notice> {
    return {
      now: () => this.now(),
      log: (line) => this.log(`claude: ${line}`),
      schedule: (run, ms) => {
        const timer = setTimeout(run, ms)
        timer.unref?.()
        return () => clearTimeout(timer)
      },
      runs: () => this.runs.values(),
      find: (id) => this.find(id),
      changed: () => this.changed(),
      become: (run, state) => this.become(run, state),
      read: (projectPath) => readPlaces(projectPath),
      mark: (projectPath, id, edit) => markSession(projectPath, id, edit),
      markAll: (projectPath, edits) => markSessions(projectPath, edits),
      grace: this.grace,
      quiet: this.quiet,
      stale: this.stale,
      heldWait: this.heldWait,
      escapedEnter: () => this.program.escapedEnter,
      /* Claude Code takes a question's answer with Enter: what is at its prompt stays, and nothing sent while it needs the person answers a decision. */
      answersWithoutEnter: false,
      isId: (id) => this.program.isId(id),
      sameProject: (run, root, id) => sameProject(run, root, id),
      sessions: () => this.sessions(),
      activity: (project) => this.activity(project),
      meter: (run, viewer) => this.meter(run, viewer),
      readiness: (run) => this.readiness(run),
      settle: (run) => this.settle(run),
      foldersChanged: (run) => this.foldersChanged(run),
      /* Started with its first prompt on its command line: held whether or not it has been recorded, and asking the person something first until it has had a turn. */
      holds: (run) => Boolean(run.lined),
      /* Scheduled wake-ups (`/loop`) bring it back too. */
      keeps: (run) => run.crons > 0 || (Boolean(run.lined) && !run.joined && !hadTurn(run)),
      /* The refusal it was waiting on the person for is answered too; and while it waits, its notice is still true whatever the session is doing (protocol 2.55.0). */
      cleared: (run) => {
        run.refused = null
      },
      stillTrue: (run, notice) => notice.state === 'needs-you' && Boolean(notice.asks) && run.refused !== null,
      /* Started in the background a moment ago and never a conversation: it goes, then its view. */
      whereNow: () => this.program.find(),
      letGo: (run, file) => {
        if (run.owned && run.joined?.handle && file && this.program.remove) {
          void this.program.remove(file, run.joined.handle).catch(() => false).finally(() => kill(run.pty))
        } else kill(run.pty)
      },
      know: (projectPath) => this.know(projectPath),
      kick: () => this.kick(),
      keepWatching: () => this.keepWatching(),
      recount: (projectPath) => this.recount(projectPath),
      toldResumed: (run) => this.toldResumed(run),
      root: (projectPath) => projectRoot(projectPath),
      sight: (projectPath, id, via, now, label) => sighted(projectPath, id, via, now, label),
    }
  }

  /** What the kit's tokens need of this module: the viewers' port, the record's readers, and what a session's kept folder holds. */
  private tokensPort(): TokensPort<Run, Places, NamedPlace, Said, WorkFacts> {
    return {
      ...this.viewersPort(),
      isToken: (token) => PLACE_TOKEN.test(token),
      root: (projectPath) => projectRoot(projectPath),
      placeKey: (place) => placeKey(place),
      placeAt: (places, key) => placeAt(places, key),
      homeOf: (places, id) => homeOf(places, id),
      byToken: (places, token) => byToken(places, token),
      /* The task started here, before the record has its step. */
      stepOf: (_run, conversation) => this.tasks.get(conversation)?.step,
      standing: (run) => this.standing(run),
      exists: (path) => existsSync(path),
      work: (folder, project) => workFactsOf(folder, { project }),
      toldFile: (token) => this.toldFileOf(token),
      readTold: (file) => readTold(file),
      /* The watch's list is kept only while a page follows along: the program itself says whether it runs, or ended. */
      runningNow: (conversation, projectPath) => this.runningNow(conversation, projectPath),
      startedKept: (token) => {
        const kept = keptPlace(keptDirOf(token, this.options.configBase, this.host()))
        const place = kept ? readPlaceKey(kept.key) : null
        if (!kept || !place) return null
        return { projectPath: kept.projectPath, projectId: kept.projectId, place: { ...place, ...(kept.kehikkoName ? { kehikkoName: kept.kehikkoName } : {}), ...(kept.partNames ? { partNames: kept.partNames } : {}) } }
      },
      doorsKept: (token) => {
        const kept = keptDoors(keptDirOf(token, this.options.configBase, this.host()))
        return kept.length ? kept.map((door) => door.name) : null
      },
      /* Kept again in its folder, when one is kept there. */
      placeMoved: (token, started) => {
        const kept = keptDirOf(token, this.options.configBase, this.host())
        if (keptPlace(kept)) this.keepPlace(kept, started)
      },
    }
  }

  private guardsPort(): GuardsPort<Run, Places, PlacedGuard, GuardAnswer | typeof CLEAR> {
    return {
      ...this.viewersPort(),
      /* Written for any token; read back only for one this module gives out. */
      guardsFile: (token, to) => (to === 'read' && !PLACE_TOKEN.test(token) ? null : join(keptDirOf(token, this.options.configBase, this.host()), 'guards.json')),
      readGuards: (file) => readKeptGuards(file),
      writeGuards: (file, guards) => writeKeptGuards(file, guards),
      guarded: (session, token, input, direct, posting) =>
        guard(
          { session, token, input, direct, posting },
          {
            program: this.program,
            startedOf: (one) => this.startedOf(one),
            host: (asked) => this.askedHost(asked, () => this.hookMatches(session, asked.token)),
            keptGuards: (one) => this.keptGuards(one),
            keepGuards: (one, guards) => { if (this.hookMatches(session, one)) this.keepGuards(one, guards) },
            ...(this.options.posting ? { posting: this.options.posting } : {}),
          },
        ),
      guardsWhat: 'call',
    }
  }

  /** What the kit's restarts need of this module: the project's folders and the host's doors; what is running it asks its own way (`running`). */
  private restartsPort(): RestartsPort<Run, Places, SessionDoor, Active> {
    return {
      ...this.viewersPort(),
      folders: (projectPath) => extraFolders(readSettings(projectPath).folders, projectPath),
      /* Its doors are said by `doorsChanged` here, with the ones that moved. */
      doorsAt: (run, kehikko) => (this.options.doors ?? hostDoors)({ projectPath: run.projectPath, projectId: run.projectId, token: run.token, kehikko }),
      withOwn: (doors, token) => withOwnDoor(doors, this.host(), token) ?? doors,
      /* A view of a session running in the background runs where it was started — unless this module started it, for its doors or folders. */
      refuses: (run, why) => (run.joined && !(run.owned && (why === 'doors' || why === 'folders')) ? 'That is a view of a session running in the background: it runs where it was started.' : null),
      /* One this module runs in the background is stopped (its conversation kept) and woken again by the page, with its files rewritten. */
      stops: (run) => (run.owned && run.joined?.handle ? this.stopOwned(run) : null),
    }
  }

  /** The record changed under the lists (a person assigned a conversation): the activity lists are said again. */
  recorded(): void {
    this.changed()
  }

  /**
   * Protocol 2.179.0: the host is told when a session's place or facts move (`content.changed`, topic `facts`, the
   * kit's `serve/facts-push`), and reads that session once, instead of asking every session each minute. Every change
   * of a run's state, place or name passes `changed`, which offers each live session's token; what the host would be
   * answered (`factsDigest`) decides whether anything moved. At most once a second per session.
   */
  private factsPush: FactsPush | null = null
  /* Made at first use, once the options are there (`host()` reads them). */
  private get facts(): FactsPush {
    return (this.factsPush ??= new FactsPush({
      /* Only to the host that started this module: with none (a test, a server run by hand) nobody is told. */
      tell: (token) => (this.host() === null ? Promise.resolve(false) : askHost('content.changed', { topic: 'facts', token }, { module: ID }).then((asked) => asked.ok, () => false)),
      digest: (token) => this.factsDigest(token),
      /* A host that started again is told every live session at once, not at their next move (the host's news feed). */
      ...(this.host() === null ? {} : { host: { module: ID, live: () => this.liveTokens() } }),
    }))
  }
  /** What was last offered of each conversation no run here holds: it is told again only when that changes. */
  private readonly factsOffered = new Map<string, string>()

  /** What the host would be answered about a run's session, cheaply: its place, whether it works, its folder and branch. Null for no run. */
  private factsDigest(token: string): string | null {
    const run = [...this.runs.values()].find((one) => one.what === 'session' && one.token === token && !one.ended)
    if (!run) return null
    const state = this.standing(run).state
    const working = state === 'busy' || state === 'asks' ? true : state === 'idle' || state === 'typing' ? false : null
    return JSON.stringify([run.at ?? null, working, run.cwd ?? null, this.branches.get(run.settled ?? run.id) ?? null])
  }

  /** The tokens of every live session: the runs here, and the conversations seen running elsewhere, by the places record. */
  private *liveTokens(): Iterable<string> {
    for (const run of this.runs.values()) if (run.what === 'session' && run.token && !run.ended) yield run.token
    for (const one of this.unviewed.values()) {
      const read = readPlaces(one.projectPath)
      const token = read.ok && Object.hasOwn(read.value.sessions, one.session) ? read.value.sessions[one.session]!.token : undefined
      if (token) yield token
    }
  }

  /** Offer every live session's move to the host: the runs here by their token, and the conversations seen elsewhere when theirs changed. */
  protected offerMoves(): void {
    /* `changed` may run while the fields are still being set. */
    if (!this.options) return
    for (const run of this.runs.values()) if (run.what === 'session' && run.token && !run.ended) this.facts.moved(run.token)
    for (const one of this.unviewed.values()) {
      const said = JSON.stringify([one.at, one.state, one.status ?? null])
      if (this.factsOffered.get(one.session) === said) continue
      this.factsOffered.delete(one.session)
      this.factsOffered.set(one.session, said)
      while (this.factsOffered.size > 512) this.factsOffered.delete(this.factsOffered.keys().next().value!)
      const read = readPlaces(one.projectPath)
      const token = read.ok && Object.hasOwn(read.value.sessions, one.session) ? read.value.sessions[one.session]!.token : undefined
      if (token) this.facts.moved(token, true)
    }
  }

  /** The activity list as it stands — one project's, or every project's (for a test, and for a page that has just arrived). */
  activity(project: string | null = null): ActivityRow[] {
    return currentActivity(row => this.outlived(row), this.runs.values(), project, this.unviewed.values(), [...this.extras.values()].flat().concat([...this.toldAdopted.values()], [...this.limited.values()].filter(item => item.reset > this.now()).map(item => item.row)), this.ownTitles, this.branches, this.tailAsks.size ? new Map([...this.tailAsks, ...this.permissionAsks]) : this.permissionAsks)
  }

  /**
   * Whether an Inbox line asking the person to look at a conversation — it needs them, its
   * background work was cut off, or it was resumed after a restart — is one they have been in since
   * (`engagedAfter`): then it is withdrawn here, whichever process runs the conversation; the host
   * never closes it on its own. Going to work counts where the record is kept (`readCutOffs`).
   */
  private outlived(row: ActivityRow): boolean {
    /* A question: a key is not an answer, sending is. */
    if (row.event === DECISION_EVENT) return false
    const sent = row.id.endsWith(':refused')
    const session = row.id.startsWith('cut-off:') ? row.id.slice(8) : row.id.startsWith('resumed:') ? row.id.slice(8) : row.id.endsWith(':refused') ? row.id.slice(0, -8) : row.state === 'attention' && !row.id.includes(':') ? row.id : null
    return session !== null && this.engagedAfter(row.project, session, row.since, false, sent)
  }

  /**
   * Hand a notice to ONE page that can pass it on — the one that began
   * following last — or hold it for the next that arrives. One, because every
   * page of this module could say it and a person should be told once.
   */
  protected noticeLabel(run: Run): string {
    const id = run.settled ?? run.id
    return saidName({
      label: run.label, projectPath: run.projectPath, id,
      words: this.ownTitles.get(id), branch: this.branches.get(id),
      started: run.joined?.startedAt ?? run.startedAt,
    })
  }

  protected afterState(run: Run): void {
    if (run.settled && isPlaceName(run.label, run.projectPath) && !this.titled.has(run.settled)) void this.settle(run).catch(() => {})
  }

  /** Hand the program what the page's emulator sent (the kit's `type`). */
  type(run: Run, data: string): void {
    if (!this.isolated.has(run)) this.viewed.type(run, data)
  }

  private resolve(project: string, session: string, edit: (entry: DecisionRecord) => boolean): void {
    const result = markSession(project, session, edit)
    if (!result.ok) return this.log(result.error)
    this.recount(project)
  }

  private decisionProject(token: string): string | undefined {
    if (!PLACE_TOKEN.test(token)) return
    const known = this.startedOf(token)?.projectPath ?? placedKeys.get(token)
    if (known) return known
    for (const project of this.projects) {
      const read = readPlaces(project)
      if (read.ok && byToken(read.value, token)) return project
    }
  }

  received(token: string, messages: readonly AgentMessage[]): void {
    if (!messages.some(one => one.from.person && one.answerItem)) return
    const project = this.decisionProject(token)
    if (!project) return
    const read = readPlaces(project)
    const hit = read.ok && byToken(read.value, token)
    if (hit) this.resolve(project, hit.id, entry => inboxDecisions(entry, hit.id, messages, this.now()))
  }

  private askDecision(run: Run, end: TurnEnd): string {
    run.decision = { ...end, at: this.now(), id: crypto.randomUUID() }
    if (run.settled) this.keepDecision(run.projectPath, run.settled, run.decision)
    else {
      run.unfiled ??= []
      run.unfiled.push(run.decision)
      this.changed()
    }
    return run.decision.id
  }

  private fileQuestions(run: Run): void {
    if (!run.settled || !run.unfiled) return
    const questions = run.unfiled
    delete run.unfiled
    for (const question of questions) this.keepDecision(run.projectPath, run.settled, question)
  }

  /**
   * Run the vendor's installer, in a pty the person is watching.
   *
   * Reached only from a press in the page — there is no other caller, and
   * nothing at server start, in the MCP door or in a project can get here. It
   * is refused outright while a usable copy is installed, so the socket is
   * not a way to run the installer again at will. The command is said on the
   * first line, exactly as it is run, before any of its output.
   */
  private readonly lifecycle = this.terminal({
    closed: CLOSED,
    home,
    environment: () => ({ ...this.program.environment(), TERM }),
    screen: (cols, rows) => this.options.screen(cols, rows),
    spawn: (...args) => this.options.spawn(...args),
    create: initial => ({ ...initial, refused: null, sentBack: false, crons: 0 }),
    cleanup: run => {
      this.facts.ended(run.token)
      removeConfig(run.config)
      removePlugin(run.plugin)
    },
    release: run => {
      if (run.key) changeAttachment(run.projectPath, (record) => releaseStart(record, run.key!, run.id), true)
    },
    stir,
    retryQuiet: true,
    isolated: run => this.isolated.has(run),
    discard: run => {
      if (!this.isolated.delete(run)) return false
      run.screen.dispose()
      this.changed()
      return true
    },
    background: async run => Boolean(this.others(await this.running(), run.id).background),
  })

  async install(asked: Extract<Opening, { what: 'install' }>, viewer: Viewer): Promise<Run | Refusal> {
    return this.lifecycle.install(asked, viewer)
  }

  /**
   * A turn of a conversation ended: added to its step's record when it was started for one (the agent kit's `stepRecorder`,
   * protocol 2.124.0). The person's words are read from Claude Code's transcript only then, and only for a
   * conversation with a step: the last prompt they typed, by the rule `lastPrompt` keeps (cutoff.ts).
   */
  private recordTurn(run: Run, end: TurnEnd): void {
    if (!this.recorder || !run.token) return
    const settled = run.settled
    const projectPath = run.projectPath
    const words = async (): Promise<string | null> => {
      const file = settled ? await recordFile(this.folderFor(projectPath, settled) ?? projectPath, settled) : null
      return file ? (lastPromptSaid(await tailOfFile(file, CUTOFF_TAIL))?.words ?? null) : null
    }
    this.recorder.turn(settled ?? run.id, { token: run.token, end, words })
  }

  /** What a step's record is owed is added now (a test; the gap is the recorder's own otherwise). */
  recorderSettled(): Promise<void> {
    return this.recorder?.settle() ?? Promise.resolve()
  }

  /**
   * Stop a task this module started (`agent.tasks`'s `stop`, protocol 2.122.0, relayed for a module since
   * 2.125.0): by the handle `start` answered or by the conversation's id. Its process ends as on a person's
   * End; a conversation this module runs in the background is stopped (`claude stop`), and kept. `gone`
   * for a conversation no task here started; `cannot`, in words, for one this module only views.
   */
  stopTask(asked: string): AgentTaskStopResult {
    const handled = this.taskHandles.get(asked)
    const session = handled?.session ?? asked
    if (!handled && !this.tasks.has(session)) return { outcome: 'gone', why: '' }
    if (handled && !handled.session && !handled.failed) {
      return { outcome: 'cannot', why: `${this.program.name} is still starting this task, so there is nothing to stop yet. Ask again once it has started.` }
    }
    const run = this.find(session)
    /* Not running here: it already stopped (or never started), and stopping a stopped run says so. */
    if (!run || run.what !== 'session' || run.ended) return { outcome: 'stopped', why: '' }
    if (run.joined && !run.owned) {
      return { outcome: 'cannot', why: `${this.program.name} runs this conversation in the background, started outside this module, so it can only be stopped where it was started.` }
    }
    this.end(run.id)
    this.log(`claude: stopped task ${session}, as the host asked`)
    return { outcome: 'stopped', why: '' }
  }

  /**
   * End a session because a person chose to. False when nothing by that id is
   * running. For a view of a background session what ends is the view: the
   * pty holds `claude attach`, and hanging that up leaves the session running.
   */
  end(id: string): boolean {
    const run = this.find(id)
    if (!run) return false
    /* A person ended it: whatever it was doing, it was not cut off (`recover`). */
    this.markWorking(run.projectPath, run.settled, 'finished')
    /* One this module runs in the background is a conversation of the person's: "End" stops it. */
    if (run.owned && run.joined?.handle) void this.stopOwned(run).finally(() => kill(run.pty))
    else kill(run.pty)
    return true
  }

  /** Stop a background conversation this module runs (`claude stop`): its conversation is kept. */
  private async stopOwned(run: Run): Promise<void> {
    const file = (await this.program.find()).file
    const handle = run.joined?.handle
    if (!file || !handle || !this.program.stop) return
    const stopped = await this.program.stop(file, handle).catch(() => false)
    this.log(`claude: ${stopped ? 'stopped' : 'could not stop'} background session ${handle} (${run.settled ?? run.id}), on a person's press`)
  }

  /**
   * End everything: this process is stopping, and nothing it started may outlive it — except a
   * conversation it runs in the background, which is the point of running it there: what ends is
   * the view, and the next start of this module attaches to it again.
   */
  endAll(): void {
    for (const item of this.limited.values()) clearTimeout(item.timer)
    this.limited.clear()
    this.toolCalls?.stop()
    for (const run of this.runs.values()) {
      kill(run.pty)
      /* This process is going: the session's doors file goes now, not when the pty says it exited. */
      removeConfig(run.config)
      removePlugin(run.plugin)
    }
  }
}

/* ------------------------------------------------------------------------ *
 * The one set of runs this process has, and the socket in front of it
 * ------------------------------------------------------------------------ */

const HELD = Symbol.for('kehikot.claude.runs')

/**
 * This process's runs, found again by whoever asks.
 *
 * On `globalThis` rather than at module scope, because Vite restarts its dev
 * server IN PROCESS when the config or anything it imports changes, and the
 * restarted server imports this file afresh. A registry at module scope would
 * be a second, empty one, with the first one's sessions still running and
 * nothing left that could find or end them.
 */
/**
 * The projects this module keeps its folder in, asked of the host at start and on a slow clock
 * (`projects.mine`, protocol 2.76.0), each taken in as if a page framed in it had asked (`know`).
 * Without it, after a restart, the asleep conversations of a project nobody has opened since are not
 * listed for delivery, so a message to one waits until the person opens that project. A host too
 * old to answer, or one that does not grant `agents:message`, is asked no more: a project is then
 * known when it is opened, as before.
 */
export const keptProjects = projectWatcher(ID, projectRoot)

/**
 * This module's message delivery loop (protocol `messageDelivery`): what it types into a session, and
 * whether its program takes a line typed during a turn. The protocol's loop does not poll the host (2.103.0):
 * it asks when the host knocks (`agent.delivery`), when a session is first listed, and every few minutes as a
 * safety. `sessions` is the runs' own list; the conformance test hands it one session to watch the loop idle.
 */
export function deliveryOf(runs: Runs, log: (line: string) => void = () => {}, sessions: () => DeliverySession[] = () => runs.deliverySessions(), ask: typeof askHost = askHost, now = Date.now) {
  /* What the protocol's delivery keeps of a peek (2.163.0, `messages.peek`: every session due in one question), except for a conversation listed only for its question (`answersOnly`): what wakes
     that one is a word to it alone — the person's, or another conversation's once per question (#694, `answersQuestion`);
     never a module's notice. */
  const filter = questionFilter(runs)
  /* A refused session is asked again after a backoff, by the protocol's loop (2.157.0). */
  return messageDelivery({ module: 'kehikot.claude', durable: true, now, queues: false, sessions, filter, asker: ask, type: (key, text, messages) => runs.deliver(key, text, messages), resume: (key, text, messages) => runs.resumeFor(key, text, messages), log })
}

/** How long one listing of the sessions serves every project's delivery: the looks of one moment read the files once. */
export const LISTED_FOR_MS = 250

/** One project's delivery, as `deliveriesOf` drives it. */
export interface ProjectDelivery {
  tick(sessions?: readonly string[]): Promise<number>
  look(): Promise<number>
}

/**
 * Delivery, one loop per project (#548). The host knocks with the project whose messages changed
 * (`agent.delivery`, `{ project }`); one loop for every session made each knock ask the host about
 * every session in every project (`messages.read`, and the host's check of this server behind each),
 * and nearly every answer was the one before. Now a knock looks at that project's sessions only; each
 * loop keeps its own safety interval, and one timer looks at every project together, so the looks of
 * one moment share one listing of the sessions. A project's loop may resume up to its own limit of
 * conversations a minute. `make` builds a project's loop from the
 * sessions it is to look at (`deliveryOf` with those).
 */
export function deliveriesOf(
  list: () => DeliverySession[],
  projectOf: (key: string) => string | undefined,
  make: (sessions: () => DeliverySession[]) => ProjectDelivery,
  options: { now?: () => number; rootOf?: (path: string) => string } = {},
) {
  const now = options.now ?? Date.now
  const rootOf = options.rootOf ?? ((path: string) => path)
  const each = new Map<string, ProjectDelivery>()
  let listed: { at: number; sessions: DeliverySession[] } | null = null
  let timer: ReturnType<typeof setInterval> | null = null
  const sessions = (): DeliverySession[] => {
    if (!listed || now() - listed.at >= LISTED_FOR_MS) listed = { at: now(), sessions: list() }
    return listed.sessions
  }
  const of = (project: string): ProjectDelivery => {
    let one = each.get(project)
    if (!one) {
      one = make(() => sessions().filter((session) => projectOf(session.key) === project))
      each.set(project, one)
    }
    return one
  }
  /* Every project a session is listed in has its loop: one that appears later gets one at the next sweep. */
  const sweep = () => {
    for (const session of sessions()) {
      const project = projectOf(session.key)
      if (project) of(project)
    }
  }
  /** One look at every project, as the timer runs it. */
  const lookAll = async (): Promise<number> => {
    sweep()
    let done = 0
    for (const one of [...each.values()]) done += await one.look()
    return done
  }
  return {
    /**
     * A knock: the project's sessions are asked about now — only those it names (`sessions`, protocol 2.162.0), else
     * every one. Without a project (an older host): every project's.
     */
    async tick(project?: string, sessions?: readonly string[]): Promise<number> {
      sweep()
      if (project !== undefined) {
        const root = rootOf(project)
        return each.has(root) ? of(root).tick(sessions) : 0
      }
      let done = 0
      for (const one of [...each.values()]) done += await one.tick(sessions)
      return done
    },
    look: lookAll,
    start(): void {
      if (timer) return
      timer = setInterval(() => void lookAll(), WAKE_EVERY_MS)
      ;(timer as { unref?: () => void }).unref?.()
    },
    stop(): void {
      if (timer) clearInterval(timer)
      timer = null
    },
    /** The projects that have a loop, for tests. */
    projects: (): string[] => [...each.keys()],
  }
}

export function theRuns(log: (line: string) => void = () => {}): Runs {
  return processRuns<Runs>(HELD, {
    terminal: TERM,
    load: () => import('./pty.ts'),
    create: spawn => new Runs({
      log, spawn, screen: headless,
      services: askedProviders(ID),
      recorder: stepRecorder({ module: ID, hostPlace: placeFromHost, askHost }),
    }),
    delivery: runs => deliveriesOf(
      () => runs.deliverySessions(),
      (key) => runs.deliveryProjects.get(key),
      (sessions) => deliveryOf(runs, log, sessions),
      {
        rootOf: (path) => {
          const root = projectRoot(path)
          return root.ok ? root.value : path
        },
      },
    ),
    projects: runs => keptProjects(runs, { log }),
    sweep: sweepKits,
    swept: swept => log(`claude: removed ${swept} plugin folder${swept === 1 ? '' : 's'} a stopped process left behind`),
    ready() {
      /* The hook a press wrote into the person's Claude Code settings names the folder this module ran
         from then: pointed at the folder running now, so a folder Kehikot no longer runs it from can go (hook.ts). */
      const hook = repairHook()
      if (!hook.ok) log(`claude: the session hook in your Claude Code settings could not be checked — ${hook.error}`)
      else if (hook.repaired) log(`claude: the session hook in ${hook.file} named another folder of this module; it now runs ${import.meta.dirname}`)
    },
  })
}

/** The headless emulator behind a run, and the addon that writes its screen out. */
export async function headless(cols: number, rows: number): Promise<Screen> {
  const [xterm, addon] = await Promise.all([import('@xterm/headless'), import('@xterm/addon-serialize')])
  const { Terminal } = (xterm as unknown as { default?: typeof xterm }).default ?? xterm
  const { SerializeAddon } = (addon as unknown as { default?: typeof addon }).default ?? addon
  /* The emulator holds the newest of those lines as cells and the older ones as text (`screen.ts`). */
  const terminal = new Terminal({ cols, rows, scrollback: SPILL.hot, allowProposedApi: true })
  const serializer = new SerializeAddon()
  terminal.loadAddon(serializer as unknown as Parameters<typeof terminal.loadAddon>[0])
  const screen = spilling(terminal as unknown as Parameters<typeof spilling>[0], serializer, { ...SPILL, kept: SCROLLBACK })
  return {
    write: screen.write,
    resize: screen.resize,
    serialize: screen.serialize,
    input: () => boxOnScreen(terminal as unknown as BufferedTerminal),
    dispose: screen.dispose,
  }
}

/** The least a server has to be for this to attach to it (Vite's may be HTTP/2, which is not `http.Server`). */
export interface Upgradable extends UpgradeServer<IncomingMessage, Duplex, Buffer> {}

/** The path the socket answers on. */
export { SOCKET } from 'kehikot-agent-kit/serve/session-server'

export const { serveSessions, sessionSockets } = sessionServers<Run, Opening, Runs>(
  'claude', SOCKET, fenced, theRuns, opening,
  (runs, said, viewer) => during(said.what === 'install' ? 'socket: install' : 'socket: open a session', () => (said.what === 'install' ? runs.install(said, viewer) : runs.open(said, viewer))),
)
