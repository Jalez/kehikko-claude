import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { topOf } from 'kehikot-agent-kit/serve/top'
import { sessionName } from 'kehikot-agent-kit/serve/names'
import { type Install, type State, type Active, BACKGROUND_STATES, ACTIVE_STATUSES, type ActiveStatus, type Running, type Backgrounded, type Program } from './programTypes.ts'
import { TELLS, configDir, answered, environment, BINARY, find, supports, READ_ONLY_DENIED, spaceRunFlags } from './programDiscovery.ts'
import { SESSION_ID, line, settled, lineageOf, sessions } from './programSessions.ts'
export { type Found, type Able, type Backgrounded, type Active, type ActiveStatus, type Running, type State, STATES, type Recorded, type Install, type Program } from './programTypes.ts'
export { configDir, home, READ_ONLY_DENIED, permissionModes, spaceRunFlags } from './programDiscovery.ts'
export { recordDirs, recordDirsLater, LABEL_CHARS, firstPrompt, type Tail, tailOf, branchesIn, turn, READ_AT_ONCE, recordFile, headOf, lineageOf } from './programSessions.ts'

export { sessionName } from 'kehikot-agent-kit/serve/names'

/**
 * How Claude Code is installed, from the vendor's own page.
 *
 *   Source: https://code.claude.com/docs/en/setup — "Install Claude Code",
 *   tab "Native Install (Recommended)", "macOS, Linux, WSL". Read 2026-10-12.
 *
 * The same page says the native installer "manages the launcher at
 * `~/.local/bin/claude` as a symlink into `~/.local/share/claude/versions/`",
 * which is the first of `usualDirs()` above, and that native installs update
 * themselves — so the same command is what "Update" runs. Windows is another
 * command on that page (`irm https://claude.ai/install.ps1 | iex`); this
 * module opens a pty and has only been run on macOS.
 *
 * It is DATA. Nothing in this file runs it: `live.ts` does, in a pty the
 * person is looking at, and only after a press in the page.
 */
const INSTALL: Install = {
  line: 'curl -fsSL https://claude.ai/install.sh | bash',
  lands: '~/.local/bin/claude',
  source: 'https://code.claude.com/docs/en/setup',
  checked: '2026-10-12',
}

/**
 * The install command, or the stand-in a test names.
 *
 * `KEHIKOT_CLAUDE_INSTALL_LINE` is a seam for tests and for walking the flow
 * without touching a real install. It comes from the environment of whoever
 * started this server — the same place PATH comes from — and never from a
 * project or a request, and whatever it says is what the page shows before
 * anything runs.
 */
function install(env: NodeJS.ProcessEnv = process.env): Install {
  const line = env.KEHIKOT_CLAUDE_INSTALL_LINE
  return line ? { ...INSTALL, line } : INSTALL
}

/* eslint-disable-next-line no-control-regex */
const ESCAPES = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g

/** Terminal output as plain text. */
export function plain(output: string): string {
  return output.replace(ESCAPES, '').replace(/\r/g, '')
}

/** Whether the installer failed for lack of permission to write where it was asked to. */
export function deniedWrite(output: string): boolean {
  return /\bEACCES\b|permission denied/i.test(plain(output))
}

/**
 * What the person is told when the installer ended and no binary was found: plain words and the
 * next step, never a stack, and short enough to be a close reason (`sayable`). The whole output
 * stays in the terminal ("See the log").
 */
function explain(output: string, exitCode: number, ran: string): string {
  const text = plain(output)
  if (exitCode === 0) return 'The installer finished, but claude was not found afterwards. See the log.'
  if (deniedWrite(text)) return "The installer can't write where it was asked to. Check that ~/.local and ~/.claude are yours, then try again."
  if (exitCode === 127 || /(curl|bash): (command )?not found/i.test(text)) return `curl or bash was not found. Install Claude Code another way: ${INSTALL.source}`
  if (/could not resolve host|failed to connect|timed out/i.test(text)) return 'The installer could not be downloaded. Check the connection, then try again.'
  return `The installer exited with ${exitCode}. See the log, or run ${ran} in a terminal.`
}

/**
 * What Claude Code is asked to report, and what each report means.
 *
 * ## How it is asked
 *
 * Claude Code runs a command of the caller's choosing when certain things
 * happen — its hooks. They are normally written in a settings file; this
 * module writes in nobody's. `--settings <json>` hands the program ADDITIONAL
 * settings for this one process, as a string on its command line: nothing is
 * put in the person's `~/.claude`, nothing in the project, and no file exists
 * anywhere. Checked on 2.1.296 with a hook of the person's own on the same
 * event: both ran. It adds; it does not replace.
 *
 * ## Which events, measured on 2.1.296 against a stand-in for the model
 *
 *     the person sends a prompt           UserPromptSubmit
 *     a tool is about to run              PreToolUse          (before any question about it)
 *     a permission question is on screen  PermissionRequest   (at once; and for the question tool, which asks through the same dialog)
 *     … six seconds later                 Notification        permission_prompt
 *     the tool has run                    PostToolUse
 *     the turn is over                    Stop
 *     … sixty seconds later               Notification        idle_prompt
 *     the turn died on an API error       StopFailure         (instead of Stop, once its retries are spent: three minutes on a refused key)
 *
 * Read as: a prompt sent or a tool finished is `working`; a question on
 * screen is `needs-you`; `Stop` is `finished`. A turn that ended on an error
 * is `needs-you` as well — nothing is finished, and nothing further happens
 * until a person looks.
 *
 * ## What cannot be told, and it is said rather than guessed at
 *
 *  - **A question asked in prose.** "Shall I go on?" as the last line of a
 *    turn is a turn that ended: `Stop`, like any other. Only what the program
 *    itself puts up as a question — a permission dialog, the question tool,
 *    an MCP server's form — is `needs-you`.
 *  - **A question being answered.** Nothing is reported when a person says
 *    yes; the next report is the tool finishing, which may be a long while.
 *    `live.ts` covers that from its own side: a person typing into a session
 *    that was waiting for them has answered it.
 *  - **An interrupt.** Esc during a turn reports nothing at all — no `Stop`,
 *    and no idle notification after it. `live.ts` covers that too, from what
 *    was measured: a working session prints several times a second, focused
 *    or not, tool running or not, so one that has printed nothing for minutes
 *    is not working, and its state goes back to unknown.
 *
 * `Elicitation` and `ElicitationResult` — an MCP server's form going up and
 * being answered — are in this copy's list of events and were not seen
 * happen: nothing here could make a server ask.
 *
 * `PreToolUse` and both `Notification`s are left alone on purpose. The first
 * says nothing the others do not, and would run a process before every tool.
 * The second arrives seconds after the fact, so a late "needs you" could land
 * on a session that has already been answered and gone on.
 */
const SIGNALS: Record<string, State> = {
  UserPromptSubmit: 'working',
  PostToolUse: 'working',
  PostToolUseFailure: 'working',
  ElicitationResult: 'working',
  PermissionRequest: 'needs-you',
  Elicitation: 'needs-you',
  StopFailure: 'needs-you',
  Stop: 'finished',
}

/**
 * The subagent events, heard beside the state signals and saying nothing of the session's state:
 * a subagent started, and one finished (research.ts). `tell.sh` carries the agent's id and type
 * from them and nothing else. Measured on 2.1.312: `SubagentStart` gives `agent_id` and
 * `agent_type`; `SubagentStop` gives those, the subagent's transcript path and its last answer.
 */
export const SUBAGENT_EVENTS = ['SubagentStart', 'SubagentStop'] as const

/**
 * Auto mode's permission check refusing an action (protocol 2.55.0), heard beside the state signals
 * and saying nothing of the session's state: the program goes on, told it was refused. Claude Code
 * fires `PermissionDenied` only in auto mode — not for a dialog the person answered no, a `deny`
 * rule or a hook's block — with `tool_name`, `tool_input`, `tool_use_id` and `reason` (its hooks
 * reference). `tell.sh` hands that payload to this module's server, which keeps a few words of it
 * (`refusalOf`) as the ask the person is shown.
 */
export const REFUSAL_EVENTS = ['PermissionDenied'] as const

function reports(command: (event: string) => string, more: Record<string, unknown> = {}): string[] {
  const hooks = Object.fromEntries(
    [...Object.keys(SIGNALS), ...SUBAGENT_EVENTS, ...REFUSAL_EVENTS].map((event) => [event, [{ hooks: [{ type: 'command', command: command(event), timeout: 5 }] }]]),
  )
  return [TELLS, JSON.stringify({ ...more, hooks })]
}

/**
 * The person's own status line, as Claude Code would run it for a session in `projectPath`: the
 * first of the project's local settings, its shared settings and the person's own
 * (`<config>/settings.json`) that names one — the order Claude Code reads them in, highest first.
 * `--settings`, above all three, is where this module's goes. Read, never written. Policy
 * (managed) settings outrank `--settings` and are not read: a status line set there replaces this
 * module's too, and the meter then reads the transcript alone.
 *
 * `none` when none names one; `other` for one this module cannot run the way Claude Code would
 * (another `type`, an `args` list, a `shell` that is not bash), which is then left alone.
 */
export function ownStatusLine(projectPath: string, env: NodeJS.ProcessEnv = process.env): { line: Record<string, unknown>; command: string } | 'none' | 'other' {
  const files = [join(projectPath, '.claude', 'settings.local.json'), join(projectPath, '.claude', 'settings.json'), join(configDir(env), 'settings.json')]
  for (const file of files) {
    let said: unknown
    try {
      said = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      continue
    }
    if (!said || typeof said !== 'object' || Array.isArray(said) || !Object.hasOwn(said, 'statusLine')) continue
    const line = (said as { statusLine?: unknown }).statusLine
    if (line === null || line === undefined) return 'none'
    if (typeof line !== 'object' || Array.isArray(line)) return 'other'
    const one = line as Record<string, unknown>
    if (one.type !== 'command' || typeof one.command !== 'string' || !one.command.trim() || one.args !== undefined) return 'other'
    if (one.shell !== undefined && one.shell !== 'bash') return 'other'
    return { line: one, command: one.command }
  }
  return 'none'
}

/** A word for `/bin/sh`, in single quotes. */
const shellWord = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`

/**
 * The status line a session started here is given (`statusline.sh`, copied into its plugin):
 * the person's own settings for it kept — padding, refresh — with the command this module's,
 * which runs theirs first. With none of theirs and `compose` ("Status line in sessions", on by
 * default), the script prints this module's own line instead (`statusline-line.mjs`): the session
 * is the module's, and its status line row is the module's to use. Null when they have none and
 * `compose` is off, or one that cannot be run that way.
 */
function statusLine(projectPath: string, script: string, env: NodeJS.ProcessEnv = process.env, compose = false): { settings: Record<string, unknown>; own: string | null } | null {
  const own = ownStatusLine(projectPath, env)
  /* None of theirs, and this module's own line wanted: its line, at no padding. Claude Code (2.1.314)
     takes a status line's output trimmed, drops blank lines, and shows nothing for an empty one —
     in its default rendering the row then collapses, in fullscreen a blank row is held — and any
     configured status line hides the "? for shortcuts" hint. With a line that says something the
     row is worth its place. */
  if (own === 'none' && compose) return { settings: { statusLine: { type: 'command', command: `/bin/sh ${shellWord(script)}`, padding: 0 } }, own: null }
  /* None of theirs and none wanted: none is added, and the context is read from the transcript
     alone. One that cannot be run as Claude Code would is left alone. */
  if (own === 'none' || own === 'other') return null
  const kept = Object.fromEntries(Object.entries(own.line).filter(([key]) => key !== 'command' && key !== 'shell' && key !== 'type'))
  return { settings: { statusLine: { ...kept, type: 'command', command: `/bin/sh ${shellWord(script)}` } }, own: own.command }
}

/**
 * A background session's handle, as `attach` is given it: one word of
 * letters, digits, dashes and underscores that does not start with a dash,
 * so that whatever the program printed it can never be read as a flag. (What
 * 2.1.296 prints is eight hex characters, the head of the session id.)
 */
const HANDLE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

/** One entry of `agents --json`, or null for anything that is not one. Nothing in it is trusted beyond its shape. */
export function readActive(raw: unknown): Active | null {
  if (typeof raw !== 'object' || raw === null) return null
  const said = raw as { sessionId?: unknown; kind?: unknown; id?: unknown; pid?: unknown; cwd?: unknown; startedAt?: unknown; name?: unknown; state?: unknown; status?: unknown }
  if (typeof said.sessionId !== 'string' || !SESSION_ID.test(said.sessionId)) return null
  const called = typeof said.kind === 'string' ? said.kind.slice(0, 40) : ''
  const kind = called === 'background' ? 'background' : called === 'interactive' ? 'interactive' : 'other'
  return {
    session: said.sessionId,
    kind,
    called,
    handle: kind === 'background' && typeof said.id === 'string' && HANDLE.test(said.id) ? said.id : null,
    pid: typeof said.pid === 'number' && Number.isSafeInteger(said.pid) && said.pid > 1 ? said.pid : null,
    cwd: typeof said.cwd === 'string' ? said.cwd.slice(0, 400) : '',
    startedAt: typeof said.startedAt === 'number' && Number.isFinite(said.startedAt) && said.startedAt > 0 ? said.startedAt : null,
    name: typeof said.name === 'string' ? said.name.slice(0, 120) : '',
    state: typeof said.state === 'string' && Object.hasOwn(BACKGROUND_STATES, said.state) ? BACKGROUND_STATES[said.state]! : null,
    status: typeof said.status === 'string' && (ACTIVE_STATUSES as readonly string[]).includes(said.status) ? (said.status as ActiveStatus) : null,
  }
}

/**
 * What is running, asked of the program itself: `claude agents --json`.
 *
 * It needs no terminal, starts no session and reads no project; measured at
 * a tenth of a second. It is asked in the environment a session would be
 * started in, so that it is the same Claude Code — the same config folder —
 * whose sessions are listed.
 *
 * Anything but a JSON array is `failed`, never an empty list: a copy that
 * answered with an error, a timeout, or something else entirely has not said
 * that nothing is running.
 */
async function active(file: string, env: NodeJS.ProcessEnv = process.env): Promise<Running> {
  let parsed: unknown
  try {
    /* Through a real pipe, whole (see `answered`): a list cut short is not a list. */
    parsed = JSON.parse(await answered(file, ['agents', '--json'], environment(env)))
  } catch {
    return { known: false, why: 'failed' }
  }
  if (!Array.isArray(parsed)) return { known: false, why: 'failed' }
  return { known: true, active: parsed.map(readActive).filter((one): one is Active => one !== null) }
}

/** What `--bg` prints when the session is under way: `backgrounded · <handle> · <name>`. */
const BACKGROUNDED = /backgrounded\s*·\s*([A-Za-z0-9][A-Za-z0-9_-]{0,63})(?![A-Za-z0-9_-])/

/** How long `--bg` is given to say what it started. */
const BACKGROUND_WAIT = 60_000

/** The first line of what the program said, short, for a log line and a sentence. */
const saidFirst = (text: string): string => line(text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ''), 200)

/**
 * `claude --bg <args>` in `cwd`, and the session it started, as `agents --json` lists it a moment
 * later (the handle it printed is the short id; the session id is read from the list). Never throws.
 */
async function background(file: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env): Promise<Backgrounded> {
  const from = performance.now()
  const said = await answered(file, ['--bg', ...args], environment(env), { cwd, timeout: BACKGROUND_WAIT, errors: true })
  const handle = BACKGROUNDED.exec(said)?.[1] ?? null
  if (!handle || !HANDLE.test(handle)) {
    /* A refusal says why. One that said nothing, or was cut off mid-way, may have started it. */
    const unsure = !saidFirst(said) || performance.now() - from >= BACKGROUND_WAIT
    return { ok: false, why: saidFirst(said) || `${BINARY} --bg said nothing`, ...(unsure ? { unsure: true as const } : {}) }
  }
  for (let tries = 0; tries < 10; tries += 1) {
    const running = await active(file, env)
    const found = running.known ? running.active.find((one) => one.kind === 'background' && one.handle === handle) : undefined
    if (found) return { ok: true, handle, active: found }
    await new Promise((done) => setTimeout(done, 300))
  }
  return { ok: false, why: `${handle} was started in the background and is not in \`agents --json\``, unsure: true }
}

/** `claude stop|rm <handle>`: whether the program said it did. */
async function command(word: 'stop' | 'rm', file: string, handle: string, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  if (!HANDLE.test(handle)) return false
  const said = await answered(file, [word, handle], environment(env), { timeout: 20_000, errors: true })
  return new RegExp(`\\b(stopped|removed)\\s+${handle}\\b`).test(said)
}

/** `--name` and the name, or nothing. Only a name `sessionName` would give is passed. */
const named = (name: string | undefined): string[] => {
  const clean = name ? sessionName([name]) : ''
  return clean ? ['--name', clean] : []
}

export const PROGRAM: Program = {
  name: 'Claude Code',
  binary: BINARY,
  find,
  supports,
  newId: () => randomUUID(),
  isId: (id) => SESSION_ID.test(id),
  /* A session id, and the brief of a task when there is one (never read as a flag; right after the
     id, as `backgroundArgs`). No flag about permissions: see "What is never here" at the top.
     `reports` is added by whoever starts it. */
  fresh: (id, name, said) => ['--session-id', id, ...(said && !said.startsWith('-') ? [said] : []), ...named(name)],
  resume: (id, name) => ['--resume', id, ...named(name)],
  settled,
  topOf: (projectPath, id) => topOf(id, (one) => lineageOf(projectPath, one)),
  sessions,
  install,
  explain,
  environment,
  reports,
  statusLine,
  settingsArgs: (settings) => (Object.keys(settings).length ? [TELLS, JSON.stringify(settings)] : []),
  /* 2.1.332's own hint: "backslash (\\) then enter for newline". */
  escapedEnter: true,
  signal: (event) => (Object.hasOwn(SIGNALS, event) ? SIGNALS[event]! : null),
  active,
  /* The handle and nothing else, and only one `readActive` let through. No
     `--settings`: the process that holds the session was started elsewhere,
     and its hooks are not this module's to add. */
  attach: (handle) => {
    if (!HANDLE.test(handle)) throw new Error('that is not a background session’s handle')
    return ['attach', handle]
  },
  /* No `--session-id`: `--bg` chooses the id. A line of this module's own goes right after the id,
     before any flag: `--mcp-config` takes every word after it. */
  backgroundArgs: (resume, name, saved, said) => {
    if (resume !== null && !SESSION_ID.test(resume)) throw new Error('that is not a session id')
    const words = said && !said.startsWith('-') ? [said] : []
    if (resume === null) return [...words, ...named(name)]
    return saved ? ['--resume', resume, ...words] : ['--resume', resume, ...words, ...named(name)]
  },
  background,
  /* Protocol 2.126.0. One argument each, so no flag takes a word that follows it. */
  readOnly: () => ['--permission-mode', 'plan', `--disallowedTools=${READ_ONLY_DENIED.join(',')}`],
  permits: spaceRunFlags,
  stop: (file, handle, env) => command('stop', file, handle, env),
  remove: (file, handle, env) => command('rm', file, handle, env),
}
