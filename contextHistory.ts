import { type Started, type Said, type Told, readHistory } from 'kehikot-agent-kit/record/context-history'
export { type Started, type Told, type Said, SAID_CHANGES, boardToldOf } from 'kehikot-agent-kit/record/context-history'
import { type SpaceNode, researchLine, type PlacedGuard, type WorkQueue } from 'kehikot-module-protocol'
import { type BetweenTools } from 'kehikot-agent-kit/serve/between-tools'
import { keepLater, readKept } from './keptTexts.ts'
import { type DoorsAsked, type HostPlace } from './doorConfig.ts'
import { ID } from './manifest.ts'
import { type Program } from './program.ts'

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

export interface ContextNeeds {
  /** Still addressed to this conversation after asynchronous work. */
  current?(): boolean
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
export { type ContextEvent, EVENTS, type HookAnswer } from 'kehikot-agent-kit/record/context-history'

/** How often, and how far apart, a filing waits for Claude Code's record of a prompt just sent. */
export { FILE_TRIES, FILE_EVERY } from 'kehikot-agent-kit/record/context-history'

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
  return readHistory(() => readKept(file) ?? '')
}

/** What the conversation behind a token was last told, in words, to show the person; null when nothing is kept. */
export function toldWords(file: string): Said | null {
  return readTold(file)?.said ?? null
}

/**
 * Known at once, and written after a quiet without holding the thread (keptTexts.ts): a burst of tool calls is one
 * write, and the same again is none. Not written: the next prompt says it again, which is the most that costs.
 */
export function writeTold(file: string, told: Told): void {
  keepLater(file, JSON.stringify(told))
}
