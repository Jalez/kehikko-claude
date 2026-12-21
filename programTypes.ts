import { type Top } from 'kehikot-agent-kit/serve/top'

/**
 * The contract for one agent. program.ts assembles the implementation from
 * programDiscovery.ts (finding and checking the CLI) and programSessions.ts
 * (reading its conversations), and supplies launch and installation details.
 *
 * What a program has to answer, and it is the whole list:
 *
 *  1. **Where is the binary?** (`find`) The desktop app starts modules with a
 *     thin PATH, so PATH alone is not an answer.
 *  2. **Can this copy do what is asked of it?** (`supports`) Only if that is
 *     cheap to tell.
 *  3. **How is a new session started, and how is one resumed?** (`fresh`,
 *     `resume`) As argv, never as a shell line.
 *  4. **Does a session exist yet, and under which id?** (`settled`) A session
 *     that was started and never spoken to may have left nothing behind, and a
 *     program that does not take an id on its command line only reveals the
 *     one it chose afterwards.
 *  5. **Which sessions does it hold for a folder?** (`sessions`) With a label
 *     — the first thing the person said — and when each was last active.
 *  6. **How is it installed?** (`install`) The vendor's own command, as data.
 *  7. **Can it say what it is doing?** (`reports`, `signal`) Whether it is
 *     working, waiting for the person, or done with its turn — said by the
 *     program itself as it happens, never read off its screen. A program that
 *     cannot is still a program this module opens; its sessions simply have
 *     no state.
 *  8. **Is a session already running somewhere this module did not start
 *     it, and can that one be shown instead?** (`active`, `attach`) Resuming
 *     a conversation another process holds starts a second process on it, so
 *     the program is asked first, every time. One it runs in the background
 *     is opened by `attach` — a view of the process that is already there,
 *     not another one. A program that cannot be asked says so (`known:
 *     false`), which is not the same answer as "nothing is running".
 *
 * ## What is never here
 *
 * A prompt of anybody's but the person's: the person types. What this module
 * sends by itself is its own fixed sentence to a conversation a restart cut
 * off mid-turn, behind a setting the person can turn off (`RESUME_LINE` in
 * live.ts), and the brief of a task Kehikot starts (`startTask`), as the first
 * prompt of the conversation started for it. And no flag
 * that widens what the program may do unless the person chose it: a conversation Kehikot starts for a
 * space runs in the permission mode the person picked for those ("Permission mode for runs that spaces
 * start", `permits`), never `bypassPermissions`, and a conversation the person opens never gets it. One
 * flag pair narrows it: a conversation that only reads (protocol 2.126.0)
 * is run in plan mode with the tools that change something refused (`readOnly`), on every start and resume,
 * and that wins over the mode above. `fresh` and `resume` name a session;
 * `reports` adds, for a copy that can take it, the one other thing on the
 * command line — the program's own hooks, pointed at this module, and its
 * status line (`statusLine`, which runs the person's own first, or prints
 * the module's own when they have none) — and that
 * is the whole command. A session opened here has exactly the permissions
 * the same command would have in any terminal.
 *
 * ## Every command line this module ever runs, and it is the whole list
 *
 *     claude --help                                   once per binary: which flags and commands it has
 *     claude --session-id <uuid> [<line>] [--name <place>] [--settings <json>] [--add-dir <folder>]... [--plugin-dir <plugin>] [--mcp-config <file>]  a new session
 *     claude --resume <uuid> [--name <place>] [--settings <json>] [--add-dir <folder>]... [--plugin-dir <plugin>] [--mcp-config <file>]      a session nothing else is running
 *     claude agents --json                            before every resume and every list: what is running. Reads; starts nothing
 *     claude attach <handle>                          a view of a session the program runs in the background
 *     claude --bg [--resume <uuid>] [<line>] [--name <place>] [--settings <json>] [--add-dir <folder>]... [--plugin-dir <plugin>] [--mcp-config <file>]
 *                                                     a conversation of a place's, started or resumed in the background
 *     claude stop <handle>                            a background session of this module's, ended by a person
 *     claude rm <handle>                              one this module started that nobody ever typed into
 *
 * A start or resume of a conversation that only reads also carries `--permission-mode plan --disallowedTools=…`
 * (`readOnly`); one of a conversation Kehikot started for a space, `--permission-mode <the person's choice>`
 * (`permits`), unless the person's choice is their own default.
 *
 * `agents --json` and `attach` were added for the eighth question, deliberately.
 * Neither carries a prompt or a permission. `<uuid>` is an id this module minted or
 * the program holds a record for; `<handle>` is a word the program itself
 * printed in `agents --json` (or `--bg`) a moment before, checked to be one word that
 * cannot be read as a flag (`HANDLE`). Nothing a page sent is ever an
 * argument.
 *
 * ## The background, and why a conversation runs there (`--bg`)
 *
 * A conversation that was a child of this module's process died with it: an
 * update of the module, a restart of Kehikot, and every agent and background
 * shell in every conversation was cut off. So a conversation this module starts
 * or resumes runs as one of Claude Code's own BACKGROUND sessions (`--bg`), and
 * the terminal in the container is only `attach`ed to it. Detaching — the module
 * stopping, the app quitting, a page reloading — leaves it running, and the
 * next start attaches again. Measured on 2.1.306:
 *
 *  - `--bg` runs the session under Claude Code's own daemon (re-parented to
 *    launchd, its own process group), prints `backgrounded · <handle> · <name>`
 *    and returns. It ignores `--session-id` ("--bg manages the session id"), so
 *    the id is the program's choice, read back from `agents --json` by handle.
 *  - `--name`, `--plugin-dir` and `--mcp-config` reach the session, and are kept
 *    as its "saved options": the same files are read again when it is woken.
 *    `--resume <id>` with NO flags wakes a stopped one under the same id with
 *    those options; with flags, a background session's conversation is carried
 *    on as a copy under a new id (which `background` reports, and the record
 *    follows).
 *  - The environment of the caller does NOT reach the session (it is the
 *    daemon's), so a background session is never asked to report through
 *    `tell.sh`: what it is doing is asked of the program (`agents --json`).
 *    Its `--settings` hold its status line only (`statusLine`), which reports
 *    with the token in its plugin instead. Measured on 2.1.310: `--settings`
 *    is kept among the saved options ("woke session … with its saved options
 *    (--settings)"), and a background session runs its status line whether or
 *    not anybody is attached.
 *  - A folder not yet trusted is refused ("Workspace not trusted"); the
 *    conversation is then opened in the terminal as before, where the trust
 *    question is asked.
 *
 * `<line>` is a first prompt: one fixed sentence of this module's (`RESUME_LINE`
 * in live.ts), sent once to a conversation that a restart cut off mid-turn,
 * behind a setting the person can turn off; or the brief of a task (`startTask`).
 * On a session in a terminal it is the program that holds it until it is at its
 * own prompt, whatever it asks before that: nothing is typed. `stop` is only ever a person's "End" on a
 * conversation this module runs in the background; `rm` only one this module
 * started a moment ago that nobody typed a character into. Never `respawn`.
 */

export interface Found {
  /** The binary, absolute, or null when no candidate is an executable file. */
  file: string | null
  /** Every directory looked in, in the order it was looked in. */
  looked: string[]
  /** The ones among them that are not from PATH: the usual places an install lands. */
  usual: string[]
}

export interface Able {
  ok: boolean
  /** What this copy lacks, for the sentence on screen. Null when ok, or when nothing could be told. */
  missing: string | null
  /**
   * Whether this copy can be made to say what it is doing (`reports`). False
   * for one too old for it and for one whose help could not be read: the
   * session is opened exactly as it always was, and has no state.
   */
  tells: boolean
  /**
   * Whether this copy can be asked what is running (`active`) and can open a
   * background session (`attach`). False for one too old for either and for
   * one whose help could not be read: nothing is asked, a session is resumed
   * as it always was, and the person is told that it was not checked.
   */
  lists: boolean
  /** Whether this copy takes a display name for a session (`--name`). */
  names?: boolean
  /** Whether this copy takes MCP servers for one process (`--mcp-config`): how a session is given its place. */
  configures?: boolean
  /** Whether this copy loads a plugin for one process (`--plugin-dir`): how a session is given `/kehikot-here`. */
  plugins?: boolean
  /** Whether this copy can be held to reading (`--permission-mode` and `--disallowedTools`): what a conversation that only reads is run with (`readOnly`). */
  reads?: boolean
  /** The modes this copy's `--permission-mode` lists as its choices, as its help spells them: what `permits` may pass. */
  modes?: string[]
  /**
   * Whether this copy runs a session in the background and can stop one (`--bg`, `stop`, `rm`):
   * how a conversation outlives this module's process. Only with `lists`, since a background
   * session is opened by `attach`.
   */
  backgrounds?: boolean
}

/** A session started or woken in the background (`--bg`), or why not. */
export type Backgrounded =
  | {
      ok: true
      handle: string
      /** What `agents --json` says of it: its session id among the rest. */
      active: Active
    }
  /** `unsure`: it may have started it all the same, so it is not to be started again elsewhere. */
  | { ok: false; why: string; unsure?: true }

/**
 * One session the program says is running now, in a process of its own.
 *
 * Read from `claude agents --json`, measured on 2.1.296 with one session open
 * in a terminal and one started with `--bg`:
 *
 *     { "pid": 82070, "cwd": "/…/project", "kind": "interactive", "startedAt": 1791893581186,
 *       "sessionId": "62bc0067-…", "name": "project-ea", "status": "idle" }
 *     { "pid": 82454, "id": "df6bd259", "cwd": "/…/project", "kind": "background", "startedAt": 1791893608110,
 *       "sessionId": "df6bd259-…", "name": "stand-in", "status": "idle", "state": "working" }
 *
 * Every folder's sessions are in the one list (it is not narrowed to the
 * directory it is asked from). A background entry may have no `pid`, `name`
 * or `status` (one that was just started). A stopped background session is
 * not in it at all — `--all` would add those, and is not passed.
 */
export interface Active {
  /** The session it holds, by the id its record is filed under. */
  session: string
  /** `background`: the program runs it with no terminal, and `attach` opens it. Anything else is a process with a terminal of its own. */
  kind: 'background' | 'interactive' | 'other'
  /** The word the program itself gave that kind. For the sentence a person reads. */
  called: string
  /**
   * What `attach` takes, for a background session: the `id` the program
   * printed — its short one. Measured: `attach` refuses the full session id
   * ("No job matching …"), and refuses the id of an interactive session the
   * same way. Null for anything that cannot be attached to.
   */
  handle: string | null
  pid: number | null
  cwd: string
  /** Milliseconds, or null when the program did not say. */
  startedAt: number | null
  name: string
  /**
   * What a background session is doing, as the program's `state` says it:
   * `working` is working, `blocked` is waiting for the person, `done` is a
   * turn that ended. Undocumented, so read by shape only: any other word, or
   * none (an interactive session has none), is null — nothing said.
   */
  state?: State | null
  /**
   * Where the session's process is, as the program's `status` says it — `idle` at its prompt,
   * `busy` on a turn, `waiting` on a question it put up, `shell` running a command the person
   * typed (the four words of Claude Code 2.1.310's session files). Unlike a background session's
   * `state`, which is the job's (a background session can be `working` at an `idle` prompt), this
   * is the process's own, and what Compact and Clear wait for. Null for any other word, or none.
   */
  status?: ActiveStatus | null
}

/** What a session's process is doing, by `agents --json`'s `status`. */
export type ActiveStatus = 'idle' | 'busy' | 'waiting' | 'shell'
export const ACTIVE_STATUSES: readonly ActiveStatus[] = ['idle', 'busy', 'waiting', 'shell']

/** The program's word for a background session's state, as this module says it. */
export const BACKGROUND_STATES: Record<string, State> = { working: 'working', blocked: 'needs-you', done: 'finished' }

/**
 * What the program said is running — or that it could not be asked, which is
 * a different answer from an empty list and must never be read as one.
 */
export type Running =
  | { known: true; active: Active[] }
  /** `too-old`: this copy has no `agents --json` or no `attach`. `failed`: it has, and the asking did not work. */
  | { known: false; why: 'too-old' | 'failed' }

/**
 * What a session is doing, as far as its program says.
 *
 *  - `working`: a turn is under way.
 *  - `needs-you`: the program has stopped to ask the person something and
 *    will not go on until it is answered.
 *  - `finished`: the turn is over and the program is at its prompt.
 */
export type State = 'working' | 'needs-you' | 'finished'
export const STATES: readonly State[] = ['working', 'needs-you', 'finished']

/** One session as the program's own records describe it. */
export interface Recorded {
  id: string
  /**
   * What the session is called: the name it was given (`--name`, `/rename`),
   * else the title Claude Code wrote for it, else the first thing the person
   * said. One line, cut short; `''` when nothing readable was found.
   */
  label: string
  /** The title Claude Code wrote for it, when it has one: what it is called when its name is only its place's (`placeName`). */
  title?: string
  /** The first thing the person said, one line, cut short. */
  firstPrompt?: string
  /** The last thing the person said, as Claude Code itself noted it. */
  lastPrompt?: string
  /** The pull requests the session opened or pushed to, newest last. */
  prs?: { number: number; url: string }[]
  /**
   * The git branches its rows say it was on (`gitBranch`), oldest first, out of the head and the
   * tail of the record this module already reads: what `conversations.finder` matches a change's
   * branch against. Only that field is read off a row; nothing of the conversation.
   */
  branches?: string[]
  /**
   * The sessions this conversation was carried on in, oldest first. Claude
   * Code resumes a conversation under a NEW id and writes `continued-in`
   * into the old record; the old id is then a step behind the conversation.
   */
  next?: string[]
  /** When the record last grew, in milliseconds. */
  lastActive: number
}

/** How the program is installed: the vendor's command, as data a page can show before it is run. */
export interface Install {
  /** Exactly what is run, as a person would type it. Shown before it runs. */
  line: string
  /** Where the installer puts the binary, for the sentence afterwards. */
  lands: string
  /** The page this command was read from, and the day it was read. */
  source: string
  checked: string
}

export interface Program {
  /** What a person calls it. */
  name: string
  /** The file it is looked for under. */
  binary: string
  /** Where it is installed: looked for without holding this process's one thread. A stand-in may answer at once. */
  find(env?: NodeJS.ProcessEnv): Found | Promise<Found>
  supports(file: string): Promise<Able>
  /** An id for a session that does not exist yet. */
  newId(): string
  /** Whether a string is spelled like one of this program's session ids. What arrives over the wire is checked with it. */
  isId(id: string): boolean
  /** The arguments that start a new session known by `id`, called `name` where the copy can take one, with a first prompt. */
  fresh(id: string, name?: string, line?: string): string[]
  /** The arguments that reopen the session `id`, called `name` where the copy can take one. */
  resume(id: string, name?: string): string[]
  /**
   * The id a started session is recorded under, or null while the program has
   * recorded nothing for it. `id` is what `fresh` was given and `since` when
   * it was started; a program that takes its id from the command line answers
   * `id` or null.
   */
  settled(projectPath: string, id: string, since: number): Promise<string | null>
  /** The top-level conversation a recorded id belongs to (the kit's sub-agent rule, `topOf`): a sub-agent's is its parent's. */
  topOf(projectPath: string, id: string): Promise<Top | null>
  /**
   * Every session the program holds for this folder, most recently active
   * first — and, of `also`, the ones it holds anywhere else (a project whose
   * folder was renamed has its earlier sessions under the old name), with
   * the sessions they were carried on in.
   */
  sessions(projectPath: string, also?: readonly string[]): Promise<Recorded[]>
  install(env?: NodeJS.ProcessEnv): Install
  /** What to tell the person when the installer ended without a binary: plain words and the next step. */
  explain(output: string, exitCode: number, ran: string): string
  /** The environment a session is started in. */
  environment(env?: NodeJS.ProcessEnv): NodeJS.ProcessEnv
  /**
   * The arguments that make the program say what it is doing: for each event
   * worth hearing, `command(event)` is the line it is to run when that
   * happens. Only ever given to a copy whose `supports()` said `tells`.
   */
  reports(command: (event: string) => string, more?: Record<string, unknown>): string[]
  /**
   * The settings that make a session started here run `script` as its status line, with the
   * person's own status line command (`own`) for it to run first and print unchanged. With none of
   * theirs, `compose` says whether the script prints this module's own line (`own` null), or the
   * session is started without one (null). Null too for one of theirs that cannot be run that way.
   * Only for a copy whose `supports()` said `tells` (`--settings`).
   */
  statusLine?(projectPath: string, script: string, env?: NodeJS.ProcessEnv, compose?: boolean): { settings: Record<string, unknown>; own: string | null } | null
  /** `--settings` and its JSON, for settings and nothing else: what a background session is given (it reports through no hook). */
  settingsArgs?(settings: Record<string, unknown>): string[]
  /** What an event the program reported says about the session, or null for one that says nothing. */
  signal(event: string): State | null
  /** Enter right after a backslash is a new line of the prompt and sends nothing. Absent: it sends. */
  escapedEnter?: true
  /**
   * Every session the program is running now, in any folder, in any process
   * — this module's own among them. Asked afresh every time: a session can
   * start or stop between two opens, so nothing here remembers an answer.
   * Only ever asked of a copy whose `supports()` said `lists`.
   */
  active(file: string, env?: NodeJS.ProcessEnv): Promise<Running>
  /** The arguments that open a view of a background session, by the handle `active` gave for it. */
  attach(handle: string): string[]
  /**
   * The arguments, after `--bg`, that start a conversation in the background (`resume` null) or wake
   * one. `saved`: it is a background session this module started, whose saved options are already
   * its own, so no other flag may be given (a flag would carry it on as a copy). `line` is a sentence
   * of this module's own to send it, or nothing.
   */
  backgroundArgs?(resume: string | null, name: string | undefined, saved: boolean, line?: string): string[]
  /** Protocol 2.126.0: the flags that hold a run to reading, added to every start and resume of a conversation that only reads. */
  readOnly?(): string[]
  /**
   * The flags that run a conversation Kehikot started for a space in the permission mode the person chose for those
   * (`spaceRunMode`): none for their own default, and none for a mode this copy does not list (`Able.modes`).
   */
  permits?(mode: string, able: Able): string[]
  /** Start or wake a session in the background, in `cwd`: `claude --bg <args>`. Only for a copy whose `supports()` said `backgrounds`. */
  background?(file: string, args: string[], cwd: string, env?: NodeJS.ProcessEnv): Promise<Backgrounded>
  /** Stop a background session by its handle; its conversation is kept. False when the program did not say it did. */
  stop?(file: string, handle: string, env?: NodeJS.ProcessEnv): Promise<boolean>
  /** Remove a background session by its handle, conversation and all. Only ever one this module started that nobody typed into. */
  remove?(file: string, handle: string, env?: NodeJS.ProcessEnv): Promise<boolean>
}
