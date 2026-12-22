import { AttachmentConflict } from 'kehikot-agent-kit/record/belong'
import { mkdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { mkdir, realpath, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { kehikotDir, moduleDir, moduleFile, within } from 'kehikot-module-protocol'
import { foldersOf, refusedFolders } from './folders.ts'
import { ID } from './manifest.ts'
import { writtenPlaces } from 'kehikot-agent-kit/record/places'
import { frozen } from 'kehikot-agent-kit/record/reads'
import { sweepRuns } from 'kehikot-agent-kit/record/runs'
import { AGENT_DEFAULTS, agentSettingsOf } from 'kehikot-agent-kit/serve/settings'
import { KeptFiles } from './keptFiles.ts'
import { SETTINGS as FIELDS } from './settings.ts'
import { type Result, type Places, FILE, type Settings, tidy, empty, NO_PROJECT } from './recordModel.ts'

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
export function change(projectPath: string | null | undefined, edit: (places: Places) => void | boolean, durable = false): Result<Places> {
  const at = located(projectPath, FILE)
  if (!at.ok) return at
  const read = kept.readSync(at.value)
  if (!read.ok) return read
  const mine = structuredClone(read.value) as Places
  /* An edit that answers false found nothing to do, and nothing is written — unless runs that ended done leave
     their places now (the agent kit's `sweepRuns`: a run is never a place's own or last open, and goes once done). */
  let declined: boolean
  try {
    declined = edit(mine) === false
  } catch (error) {
    if (error instanceof AttachmentConflict) return { ok: false, error: error.message }
    throw error
  }
  const swept = sweepRuns(mine)
  if (declined && !swept) return { ok: true, value: mine }
  const value = frozen(mine)
  if (durable) {
    try {
      kept.commit(at.value, value)
    } catch {
      return { ok: false, error: 'Could not save the attachment. Check the project folder and retry.' }
    }
  } else kept.set(at.value, value)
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
