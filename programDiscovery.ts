import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { askedHosts, LAUNCH_SECRET_ENV, launchKeyOf, personEnv } from 'kehikot-module-protocol/serve'
import { type Found, type Able } from './programTypes.ts'

/* ------------------------------------------------------------------------ *
 * Claude Code
 * ------------------------------------------------------------------------ */

export const BINARY = 'claude'

/**
 * Where Claude Code keeps what it knows: `~/.claude`, or wherever
 * `CLAUDE_CONFIG_DIR` says — the variable the program itself honours, which
 * is also how a test points this at a scratch folder. Read, never written.
 */
export function configDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.CLAUDE_CONFIG_DIR || join(home(env), '.claude')
}

/** The home folder as the environment names it, which is what the program itself and its installer go by. */
export function home(env: NodeJS.ProcessEnv = process.env): string {
  return env.HOME || homedir()
}

/**
 * The places an install usually lands that a thin PATH leaves out.
 *
 * `~/.local/bin` first: it is where the vendor's own installer puts the
 * launcher (see `INSTALL` below), so it is the one that must be here for
 * "install, then carry on" to work under the desktop app.
 */
/**
 * A place outside the home folder (Homebrew's prefixes). `KEHIKOT_CLAUDE_ROOT` puts them under a folder of
 * its own, so a test looks in places that are empty rather than in this machine's real Homebrew (the home
 * folder is already the test's own). Unset, as it is in the app, they are the real places.
 */
function onThisMachine(env: NodeJS.ProcessEnv, path: string): string {
  const root = env.KEHIKOT_CLAUDE_ROOT ?? process.env.KEHIKOT_CLAUDE_ROOT
  return root ? join(root, path) : path
}

function usualDirs(env: NodeJS.ProcessEnv): string[] {
  const at = home(env)
  return [
    join(at, '.local', 'bin'),
    join(at, '.claude', 'local'),
    onThisMachine(env, '/opt/homebrew/bin'),
    onThisMachine(env, '/usr/local/bin'),
    join(at, '.npm-global', 'bin'),
    join(at, '.bun', 'bin'),
  ]
}

async function runnable(file: string): Promise<boolean> {
  try {
    /* `stat` follows a link, so a launcher that is a symlink to a version
       that has been deleted is not a binary. */
    if (!(await stat(file)).isFile()) return false
    await access(file, constants.X_OK)
    return true
  } catch {
    return false
  }
}

export async function find(env: NodeJS.ProcessEnv = process.env): Promise<Found> {
  const looked: string[] = []
  const usual = usualDirs(env)
  const dirs = [...(env.PATH ?? '').split(delimiter).filter(Boolean), ...usual]
  for (const dir of dirs) {
    if (looked.includes(dir)) continue
    looked.push(dir)
    const file = join(dir, BINARY)
    if (await runnable(file)) return { file, looked, usual }
  }
  return { file: null, looked, usual }
}

/**
 * The two flags this module cannot work without. Checked against the
 * installed 2.1.296 with `claude --help`, not written from memory:
 *
 *     --session-id <uuid>   Use a specific session ID for the conversation (must be a valid UUID)
 *     -r, --resume [value]  Resume a conversation by session ID, or open interactive picker …
 */
const NEEDS = ['--session-id', '--resume']

/**
 * The flag state is told through. Not needed: a copy without it is opened as
 * before and has no state. From the same help text:
 *
 *     --settings <file-or-json>  Path to a settings JSON file or a JSON string to load additional settings from
 */
export const TELLS = '--settings'

/**
 * The two commands the eighth question is asked with. Not needed either: a
 * copy without them resumes a session as before, and says it did not check.
 * From the same help text, under "Commands:" —
 *
 *     agents [options]   Manage background agents
 *     attach <id|name>   Open a background session in this terminal. <id> is the short id that
 *                        `claude --bg` prints and `claude agents` lists. …
 *
 * and from `claude agents --help`:
 *
 *     --json   Print active sessions (interactive and background) as a JSON array and exit
 *              (for scripting; does not require a TTY)
 *
 * Looked for as COMMANDS — a word at the start of a help line — because
 * `--agents <json-or-file>` is an older, unrelated option whose name contains
 * the first one.
 */
const LISTS = [/^\s*agents\b/m, /^\s*attach\b/m]

/**
 * The flag a session is named with, so that Claude Code's own lists (its
 * agents view, `/resume`, Remote Control) call it after its place. From the
 * help of 2.1.303:
 *
 *     -n, --name <name>   Set a display name for this session
 */
const NAMES = '--name <'

/**
 * The flag a session is given its Kehikot doors with, each carrying the
 * session's place token. From the help of 2.1.304:
 *
 *     --mcp-config <configs...>   Load MCP servers from JSON files or strings (space-separated)
 *
 * Measured on 2.1.304 with a scratch config: a server in the file under a
 * name the person's own config also has REPLACES theirs for this process, and
 * their other servers are kept (no `--strict-mcp-config`).
 */
const CONFIGURES = '--mcp-config <'

/**
 * The flag a session is given this module's skills with, for that one process (see skills.ts).
 * From the help of 2.1.304:
 *
 *     --plugin-dir <path>   Load a plugin from a directory or .zip for this session only
 *
 * Measured on 2.1.304 with a scratch config: the plugin's skill is listed as
 * `kehikot:kehikot-here`, typing `/kehikot-here` runs it, and nothing is written for it.
 */
const PLUGINS = '--plugin-dir <'

/**
 * The two flags a conversation that only reads is run with (protocol 2.126.0, `readOnly`), on every start and every
 * resume: plan mode, in which Claude Code reads and proposes and changes nothing, and the tools that change something
 * refused outright, ExitPlanMode among them, so the conversation cannot leave plan mode even when the person answers
 * yes in its terminal. Bash is refused whole: Claude Code cannot tell a command that reads from one that writes, and
 * Read, Grep and Glob read the project. MCP tools the host's doors hold (they list such a caller only read-only tools,
 * and refuse the rest). From the help:
 *
 *     --permission-mode <mode>      Permission mode to use for the session (choices: "acceptEdits", "bypassPermissions", "default", "plan")
 *     --disallowedTools, --disallowed-tools <tools...>  Comma or space-separated list of tool names to deny (e.g. "Bash(git:*) Edit")
 */
const READS = ['--permission-mode <', '--disallowedTools']
export const READ_ONLY_DENIED = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash', 'ExitPlanMode'] as const

/**
 * The permission modes a copy's help lists for `--permission-mode`. From the help of the copy installed on 2026-12-10:
 *
 *     --permission-mode <mode>   Permission mode to use for the session
 *                                (choices: "acceptEdits", "auto",
 *                                "bypassPermissions", "manual",
 *                                "dontAsk", "plan")
 *
 * The choices wrap over lines, so everything up to the closing parenthesis is read. None for a help without them.
 */
export function permissionModes(help: string): string[] {
  const listed = /--permission-mode <[^>]*>[^(]*\(choices:([^)]*)\)/.exec(help)?.[1] ?? ''
  return [...listed.matchAll(/"([A-Za-z]{1,32})"/g)].map((one) => one[1]!)
}

/**
 * `--permission-mode <mode>` for a conversation Kehikot started for a space (`spaceRunMode` in settings.ts): nothing for
 * the person's own default, for a mode this copy does not list, or for `bypassPermissions`, which is never offered.
 */
export function spaceRunFlags(mode: string, able: Pick<Able, 'modes'>): string[] {
  if (mode === 'bypassPermissions' || !able.modes?.includes(mode)) return []
  return ['--permission-mode', mode]
}

/**
 * What a copy that runs sessions in the background has: the flag, and the commands that stop and
 * remove one. From the help of 2.1.306:
 *
 *     --bg, --background   Start the session in the background and return immediately. Prints the id that
 *                          `claude attach`, `logs`, `stop` and `rm` take; …
 *     rm <id>              Delete a background session, …
 *     stop|kill <id>       Stop a background session. Its conversation is kept: …
 */
const BACKGROUNDS = [/--bg\b/, /^\s*stop\b/m, /^\s*rm\b/m]

const able = new Map<string, Able>()

/**
 * What the program prints for a command that only answers — `--help`,
 * `agents --json` — read through a real pipe.
 *
 * Measured on 2.1.296: read directly by this process, `claude --help` arrives
 * as its first 8190 bytes of 22116. Node hands a child a socket for its
 * standard output, the program exits without waiting for one to drain, and
 * the rest is lost — silently, and with exit code 0. The "Commands:" section
 * is at the end of the help, and a list of thirty running sessions is longer
 * than that too, so both answers this module depends on would be cut short
 * and read as "has no such command" and "not a list".
 *
 * So the program writes into a pipe the shell made, and `cat` passes it on:
 * all 22116 bytes arrive. The line given to `sh` is a constant; the binary
 * and its arguments are positional parameters and are never part of it.
 * Nothing is typed into the program (its standard input is closed), and what
 * comes back is `''` for anything that went wrong.
 */
export function answered(file: string, args: readonly string[], env?: NodeJS.ProcessEnv, more: { cwd?: string; timeout?: number; errors?: boolean } = {}): Promise<string> {
  /* `errors`: what the program says on its standard error is part of the answer (`--bg` refusing). */
  const line = more.errors ? '"$0" "$@" </dev/null 2>&1 | /bin/cat' : '"$0" "$@" </dev/null | /bin/cat'
  return new Promise((done) => {
    const child = execFile('/bin/sh', ['-c', line, file, ...args], { timeout: more.timeout ?? 8000, maxBuffer: 16 * 1024 * 1024, ...(env ? { env } : {}), ...(more.cwd ? { cwd: more.cwd } : {}) }, (error, stdout) =>
      done(error && !more.errors ? '' : String(stdout ?? '')),
    )
    child.on('error', () => done(''))
  })
}

/**
 * Whether this copy has the flags above, asked once per binary per build.
 *
 * `--help` starts no session and reads no project. It is asked rather than a
 * version compared because the flag is the dependency: a version number is a
 * guess about which release grew it. A copy whose help cannot be read at all
 * is NOT called too old — nothing was learned, and "update" would be advice
 * about a thing nobody looked at.
 */
export async function supports(file: string): Promise<Able> {
  let stamp = file
  try {
    stamp = `${file}@${(await stat(file)).mtimeMs}`
  } catch {
    /* Gone between being found and being asked. Unknown, like any other failure below. */
  }
  const known = able.get(stamp)
  if (known) return known
  const stdout = await answered(file, ['--help'])
  /* Nothing was learned, so nothing extra is passed either: a flag this copy
     turned out not to have would stop it from starting at all. */
  const said: Able = !stdout
    ? { ok: true, missing: null, tells: false, lists: false, names: false, configures: false, plugins: false, backgrounds: false, reads: false, modes: [] }
    : (() => {
        const missing = NEEDS.find((flag) => !stdout.includes(flag)) ?? null
        const lists = LISTS.every((command) => command.test(stdout))
        return { ok: missing === null, missing, tells: stdout.includes(TELLS), lists, names: stdout.includes(NAMES), configures: stdout.includes(CONFIGURES), plugins: stdout.includes(PLUGINS), backgrounds: lists && BACKGROUNDS.every((one) => one.test(stdout)), reads: READS.every((one) => stdout.includes(one)), modes: permissionModes(stdout) }
      })()
  able.set(stamp, said)
  return said
}

/**
 * The variables a Claude Code session exports to what it starts. A module
 * started from inside one (somebody ran `./run.sh` in a Claude Code terminal)
 * would hand them on, and the session opened here would believe it was a
 * child of that one.
 */
const NESTED = [
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_AGENT',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_BRIDGE_SESSION_ID',
  'CLAUDE_PID',
  'CLAUDE_JOB_DIR',
  'CLAUDE_EFFORT',
]

/**
 * A session's environment: the person's (`personEnv`, without the host's own `bun` this module was
 * started with first on its PATH and `BUN_BE_BUN`), without the variables that say it is nested.
 * A session given the host's `bun` without `BUN_BE_BUN` boots the host on every `bun` it calls.
 *
 * A background session's environment is the daemon's, not this one: the daemon started by a
 * `--bg` from here gets it, one already running keeps what it was started with.
 */
export function environment(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = personEnv(env)
  for (const name of NESTED) delete out[name]
  /* The launch key, for the session's hook scripts (`tell.sh`, `context.sh`, …): the one this module was
     started with, else the host's (`launchKeyOf`, as `launchKey` in doorConfig.ts), so a session started before the host asks for it still
     carries it once it does. None from a host that keeps none. */
  const key = launchKeyOf(askedHosts(env)[0], env)
  if (key) out[LAUNCH_SECRET_ENV] = key
  return out
}
