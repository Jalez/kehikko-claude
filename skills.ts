import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { WELL_KNOWN, moduleSkillsSchema, skillPath, skillTextIssue, skillsThatLoad, type KehikkoSkill, type ModuleSkill, type ProvidingManifest } from 'kehikot-module-protocol'
import { askedHosts, launchSecretFile, originFor, preferred, registryDir } from 'kehikot-module-protocol/serve'

import { GUARD_MATCHER } from './context.ts'
import { configDirOf, type SessionDoor } from './doorConfig.ts'
import { ID, MANIFEST, PREFERRED_PORT } from './manifest.ts'
import { configDir } from './program.ts'
import { stableAddress } from './restarted.ts'
import { PLACE_TOKEN } from './record.ts'

/**
 * The Claude Code skills this module offers (protocol 2.5.0, `declares.skills`), in one list.
 *
 * Each is ONE file, a SKILL.md, kept in `plugin/skills/<name>/SKILL.md`. That file is a template:
 * it names no port. Where it says `{{origin}}` this module writes the origin it is really serving
 * on (`serveFrom`, from the port Vite ended up bound to), and where it says `{{version}}` the
 * skill's version. So a module that had to take another port than 8010 still gives out a skill
 * that reaches it, and a person can paste the skill's own version back to us.
 *
 *  - **A session this module starts** is given it, with every other module's, for that one process:
 *    `--plugin-dir` on its command line, beside `--mcp-config` (see `start` in live.ts). The folder
 *    passed is assembled for the session (`sessionPlugin`), in this user's temporary folder and removed
 *    when it ends — never the template, and nothing is written into `~/.claude`. Measured on 2.1.304 with a scratch
 *    config: the plugin's skill is listed as `kehikot:kehikot-here`, and the bare
 *    `/kehikot-here` runs it.
 *  - **A host** asks for the text at `skillPath(name)` and shows it; a person presses Install
 *    there to put it in their own `~/.claude/skills/<name>/` for conversations started outside
 *    Kehikot. This module never installs anything.
 *
 * A skill's `version` is the first twelve hex digits of the sha256 of its text as served, with
 * the origin filled in and `{{version}}` still unfilled (the version cannot hash itself). Any
 * change to the template or to the origin changes it, and so does the text a host hashes: an
 * installed copy nobody edited is then "outdated", and the host's sync updates it.
 */

/** The plugin folder as kept here: the templates. A session is given `sessionPlugin()` instead. */
export const PLUGIN_DIR = join(import.meta.dirname, 'plugin')

/** What a template says where the origin goes, and where its version goes. */
export const ORIGIN_SLOT = '{{origin}}'
export const VERSION_SLOT = '{{version}}'
/**
 * Where the host's launch key file goes (protocol 2.153.0, `launchSecretFile`): `/kehikot-here`'s curl
 * reads the key from it into its `Authorization` header (`--variable`/`--expand-header`), so a
 * conversation Kehikot did not start can still reach this module's doors, and the key is never in the
 * skill, in argv, or printed. The file is the host's, 0600; nothing here reads or copies it.
 */
export const LAUNCH_KEY_SLOT = '{{launchKey}}'

/** The launch key file of the host this module answers to: the one that started it, else the first it would ask. */
export function launchKeyFile(env: Record<string, string | undefined> = process.env): string {
  const file = launchSecretFile(askedHosts(env)[0], env)
  /* The path sits in single quotes in the skill: one that holds a quote is left out (curl then says it cannot read it). */
  return file && !file.includes("'") ? file : ''
}

interface Offered {
  name: string
  /** One sentence for the person choosing, at most 200 characters. */
  summary: string
}

const OFFERED: readonly Offered[] = [
  {
    name: 'kehikot-here',
    summary: 'Type /kehikot-here in any Claude Code conversation to assign that conversation to the kehikko on screen in Kehikot.',
  },
]

const LOOPBACK_ORIGIN = /^http:\/\/127\.0\.0\.1:\d{1,5}$/

/** The origin this process serves on. Until it is listening, the port it will try first. */
let served = originFor(preferred(PREFERRED_PORT))

/** Say the origin this process is really on (`http://127.0.0.1:<port>`). Refuses anything else. */
export function serveFrom(origin: string): void {
  if (!LOOPBACK_ORIGIN.test(origin)) throw new Error(`not a loopback origin: ${JSON.stringify(origin)}`)
  served = origin
}

/** The origin the skills are written for now. */
export const servedOrigin = (): string => served

/** A skill's SKILL.md as kept here, unfilled. */
export function skillTemplate(name: string): string | null {
  if (!OFFERED.some((one) => one.name === name)) return null
  return shipped(join(PLUGIN_DIR, 'skills', name, 'SKILL.md'))
}

const sha12 = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 12)

/** A template filled in for one origin: the text as served, and its version. */
export function fill(template: string, origin: string, launchKey: string = launchKeyFile()): { text: string; version: string } {
  const placed = template.replaceAll(ORIGIN_SLOT, origin).replaceAll(LAUNCH_KEY_SLOT, launchKey)
  const version = sha12(placed)
  return { text: placed.replaceAll(VERSION_SLOT, version), version }
}

/** A skill's SKILL.md as this module serves it, for `origin` (the one it is on, by default). */
export function skillText(name: string, origin = served): string | null {
  const template = skillTemplate(name)
  return template === null ? null : fill(template, origin).text
}

/** What the manifest declares: name, summary and version of each, for `origin`. */
export function skillDeclarations(origin = served): ModuleSkill[] {
  return OFFERED.map((one) => ({ name: one.name, summary: one.summary, version: fill(skillTemplate(one.name)!, origin).version }))
}

/** The skill a path asks for (`skillPath(name)`), or null for a path that is not one of ours. */
export function skillAt(path: string): { name: string; text: string } | null {
  for (const one of OFFERED) {
    if (skillPath(one.name) !== path) continue
    const text = skillText(one.name)
    if (text === null || skillTextIssue(text, one.name)) return null
    return { name: one.name, text }
  }
  return null
}

/** Whether a path is one this module serves a skill on: what `doors()` hands to `answer`. */
export const isSkillPath = (path: string): boolean => OFFERED.some((one) => skillPath(one.name) === path)

const MARKER = '.kehikot-skill.json'
const FETCH_MS = 1500

/** What a session's skills were gathered with. */
export interface GatherOptions {
  base?: string
  fetch?: typeof fetch
  log?: (line: string) => void
  /** Where the person's skills are kept; `CLAUDE_CONFIG_DIR` or `~/.claude` by default. Read, never written. */
  claudeDir?: string
  timeoutMs?: number
  /** The folder to write the plugin into, replacing it — a background conversation's kept one (`keptDirOf`). A new one when absent. */
  into?: string
  /**
   * The session's place token. Given, the plugin also holds the hooks that tell the session where
   * it is (`context.sh`, see context.ts), with the token and this module's address beside them.
   */
  token?: string | null
  /** Where this module's registration is: where the hook looks when the origin it was given stops answering. */
  registration?: string
  /**
   * The skills the person wrote for the session's kehikko (protocol 2.53.0), as the host handed them:
   * each put in the plugin as it is, before any module's, so a name the person chose is theirs.
   */
  kehikkoSkills?: readonly KehikkoSkill[] | null
  /** What `guard.sh` prints when Kehikot does not answer (`unguardedHook`): written beside the token. Absent: the script's own words. */
  unguarded?: string | null
}

/** Whether the person already installed `name` at `version` through Kehikot (its marker says the same version). */
async function installed(dir: string, name: string, version: string): Promise<boolean> {
  try {
    const marker = JSON.parse(await readFile(join(dir, 'skills', name, MARKER), 'utf8')) as { version?: unknown }
    return marker.version === version
  } catch {
    return false
  }
}

async function getText(origin: string, path: string, options: GatherOptions): Promise<{ status: number; body: string } | null> {
  const control = new AbortController()
  const timer = setTimeout(() => control.abort(), options.timeoutMs ?? FETCH_MS)
  try {
    const response = await (options.fetch ?? fetch)(`${origin}${path}`, { signal: control.signal, headers: { accept: 'application/json, text/markdown, text/plain' } })
    return { status: response.status, body: await response.text() }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The plugin folder a session started here is given with `--plugin-dir`: ONE plugin, `kehikot`,
 * holding the skills of every module on the session's kehikko (those whose door it was given) and
 * this module's own.
 *
 * Each module's manifest is read at its origin (the door's) and each skill it declares fetched at
 * `skillPath(name)`; a text the protocol's `skillTextIssue` refuses is left out with one log line.
 * A module that does not answer is skipped with one line, and the start goes on. A skill the person
 * installed through Kehikot at the same version (`~/.claude/skills/<name>/.kehikot-skill.json`) is
 * left out so it is not listed twice; at another version the session's copy, which is current, is
 * used. The first module to offer a name keeps it.
 *
 * A kehikko-bound skill (protocol 2.12.0: its declaration lists `needs`) is included only when
 * every need is met on the session's kehikko — which is what the doors are: the host gives a session
 * the doors of the modules placed on its kehikko (`doorsFor` in the host). The rule is the
 * protocol's (`skillsThatLoad`, 2.44.0), judged on the modules' MANIFESTS, so a need for what a
 * module provides, says or asks for (`{ provides: 'steps' }`) is met by one that says it. One that
 * is not met is left out with one log line saying what is missing in words (`needSaid`); its text is
 * not fetched. A module with no MCP door is not seen this way, so a skill cannot need one.
 *
 * The folder also lists the skills the session has (`HELD_FILE`, `heldSkills`), for its notes.
 *
 * The folder is new for each session, 0700, in this user's temporary folder, and the caller removes
 * it (`removePlugin`) when the session ends. Null only when there is nothing to offer AND no token:
 * a session given a token always has its folder, for the hooks that tell it its place
 * (`writeContextHooks`) and its status line — even when every skill is one the person installed.
 */
export async function sessionPlugin(doors: readonly SessionDoor[], options: GatherOptions = {}): Promise<string | null> {
  const log = options.log ?? (() => {})
  const claudeDir = options.claudeDir ?? configDir()
  const found = new Map<string, string>()
  /* The skills the session will have: those put in its plugin, and those the person installed at the same version. */
  const held = new Set<string>()
  /* `already`: the person installed it at this version (`installed`, asked before). */
  const take = (name: string, text: string, version: string, from: string, already: boolean) => {
    if (found.has(name)) return log(`claude: skill ${name} from ${from} left out — this kehikko or another module already has one by that name`)
    held.add(name)
    if (already) return log(`claude: skill ${name} is already installed (${version}) — not listed twice`)
    found.set(name, text)
  }
  /* The person's own skills for this kehikko first (protocol 2.53.0): never "installed" elsewhere, so always put in. */
  for (const one of options.kehikkoSkills ?? []) {
    if (found.has(one.name) || skillTextIssue(one.text, one.name)) continue
    held.add(one.name)
    found.set(one.name, one.text)
  }
  for (const one of skillDeclarations()) take(one.name, skillText(one.name)!, one.version, ID, await installed(claudeDir, one.name, one.version))

  const origins = new Map<string, string>()
  for (const door of doors) {
    if (door.module === ID) continue
    try {
      const origin = new URL(door.url).origin
      if (!origins.has(origin)) origins.set(origin, door.module)
    } catch {
      /* Not a URL: isDoor refused it already. */
    }
  }
  /* First every module's manifest, so that a skill's needs are judged on all of them (protocol 2.21.0: a need
     can be what a module provides, says or asks for, which only its manifest tells). */
  const manifests = await Promise.all(
    [...origins].map(async ([origin, module]) => {
      const said = await getText(origin, WELL_KNOWN, options)
      if (said === null) {
        log(`claude: ${module} did not answer at ${origin} — its skills are not loaded in this session`)
        return null
      }
      /* The host's own door, or a module that is not one: nothing to offer, and nothing to say. */
      if (said.status !== 200) return null
      try {
        const manifest = JSON.parse(said.body) as ProvidingManifest & { name?: unknown; declares?: { skills?: unknown } }
        return manifest && typeof manifest === 'object' ? { origin, module, manifest } : null
      } catch {
        return null
      }
    }),
  ).catch(() => [])
  /* The modules on the session's kehikko, as manifests (`skillsThatLoad` takes no bare ids): this module, which
     starts it, each one that answered, and by id alone each door that did not, which then meets only id needs. */
  const present: ProvidingManifest[] = [selfManifest()]
  const names = new Map<string, string>([[ID, 'Claude']])
  for (const one of manifests) {
    if (!one || typeof one.manifest.id !== 'string') continue
    present.push(one.manifest)
    if (typeof one.manifest.name === 'string' && one.manifest.name.trim()) names.set(one.manifest.id, one.manifest.name.trim().slice(0, 80))
  }
  for (const door of doors) if (!present.some((one) => one.id === door.module)) present.push({ id: door.module })
  const nameOf = (id: string) => names.get(id) ?? id
  const gathered = await Promise.all(
    manifests.map(async (one) => {
      if (!one) return []
      const { origin, module, manifest } = one
      const parsed = moduleSkillsSchema.safeParse(manifest.declares?.skills ?? [])
      if (!parsed.success) {
        log(`claude: ${module} declares skills that are not a valid list — none loaded`)
        return []
      }
      const { load: declared, left } = skillsThatLoad(parsed.data, present, nameOf)
      for (const out of left) log(`claude: skill ${out.skill.name} from ${module} left out — it needs ${out.said} on this kehikko`)
      const texts = await Promise.all(declared.map((skill) => getText(origin, skillPath(skill.name), options)))
      return declared.flatMap((skill, i) => {
        const got = texts[i]
        if (!got || got.status !== 200) {
          log(`claude: ${module} did not give skill ${skill.name} (${got?.status ?? 'no answer'}) — left out`)
          return []
        }
        const issue = skillTextIssue(got.body, skill.name)
        if (issue) {
          log(`claude: skill ${skill.name} from ${module} refused — ${issue}`)
          return []
        }
        return [{ module, skill, text: got.body }]
      })
    }).map((one) => one.catch(() => [])),
  )
  const marked = await Promise.all(gathered.flat().map((one) => installed(claudeDir, one.skill.name, one.skill.version)))
  gathered.flat().forEach((one, i) => take(one.skill.name, one.text, one.skill.version, one.module, marked[i]!))
  /* A session with a token is given its plugin whatever skills it holds: its hooks (`context.sh`)
     and its status line live there, and they are how it is told its place and filed. With every
     skill already installed in the person's own config there was no folder, so no hook ran. */
  const hooked = options.token && PLACE_TOKEN.test(options.token) ? options.token : null
  if (found.size === 0 && !hooked) return null

  /* The whole folder, in memory first: what each file holds and its mode. */
  const files = new PluginFiles()
  files.put(join('kehikot', 'pid'), String(process.pid), 0o600)
  for (const [name, text] of found) files.put(join('skills', name, 'SKILL.md'), text, 0o600)
  if (hooked) writeContextHooks(files, hooked, options.registration ?? join(registryDir(), `${ID}.json`), stableAddress(doors, ID))
  const unguarded = hooked ? options.unguarded : undefined
  const list = [...held].sort()
  files.put(HELD_FILE, `${JSON.stringify(list)}\n`, 0o600)
  /* Last, so a folder with its plugin.json is a whole one. */
  files.put(join('.claude-plugin', 'plugin.json'), shipped(join(PLUGIN_DIR, '.claude-plugin', 'plugin.json')), 0o600)

  const base = configDirOf(options.base)
  await mkdir(base, { recursive: true, mode: 0o700 })
  await chmod(base, 0o700)
  /* A kept folder (`into`) that already holds exactly this is used as it is: nothing read but its stamp, nothing
     written. Otherwise it is brought up to date in place — a file whose bytes and mode are already those is not
     written again — and whatever this start did not write is taken away after (`PluginFiles`). */
  const stamp = files.stamp(unguarded ?? '')
  let dir: string
  if (options.into) {
    dir = options.into
    if ((await readFile(join(dir, STAMP_FILE), 'utf8').catch(() => null)) === stamp && (await files.whole(dir))) {
      await keepFresh(dir)
      heldBy.set(dir, list)
      return dir
    }
    await mkdir(dir, { recursive: true, mode: 0o700 })
  } else dir = await mkdtemp(join(base, 'plugin-'))
  await chmod(dir, 0o700)
  await files.write(dir)
  if (unguarded && (await writeUnguarded(dir, unguarded))) files.kept(UNGUARDED_FILE)
  /* What is written beside them at every start and wake (`writeOwnStatusLine`, `writeComposer`) stays for those to say. */
  if (options.into) await files.sweep(dir, [join('kehikot', 'statusline'), join('kehikot', 'compose')])
  /* The stamp last: a folder whose stamp says this holds all of it. */
  await putFile(join(dir, STAMP_FILE), stamp, 0o600)
  /* A file left as it was keeps the time it was first written: made new, or the night's clean takes it (`keepFresh`). */
  if (options.into) await keepFresh(dir)
  heldBy.set(dir, list)
  return dir
}

/**
 * Make every file and folder under `dir`, and it, look written now — times only, no byte is written.
 *
 * A session's folders are in this user's temporary folder, and macOS cleans that folder every night at 03:35
 * (`com.apple.bsd.dirhelper`, `CLEAN_FILES_OLDER_THAN_DAYS` 3): every file nobody wrote for three days goes,
 * whatever still runs it. A plugin folder is written once and then only read, and reading it does not count, so
 * a session that ran three days lost its hook scripts: every hook exited 127 and its guard did not run
 * (Jalez/kehikko-claude#174). Called at a start or wake, at a session's hooks and for every session this process
 * holds open (`Runs.keepLive`). Never throws.
 */
export async function keepFresh(dir: string, now = new Date()): Promise<void> {
  const walk = async (at: string): Promise<void> => {
    let entries
    try {
      entries = await readdir(at, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const path = join(at, entry.name)
      if (entry.isDirectory()) await walk(path)
      await utimes(path, now, now).catch(() => {})
    }
  }
  await walk(dir)
  await utimes(dir, now, now).catch(() => {})
}

/** What a session's plugin folder holds, as one hash (`PluginFiles.stamp`): beside `.claude-plugin`, never read by Claude Code. */
export const STAMP_FILE = join('kehikot', 'contents')

/** What each plugin folder this process wrote lists as the session's skills (`heldSkills`), so a hook's asking reads no file. */
const heldBy = new Map<string, string[]>()

/**
 * The files this module ships (the plugin's scripts and its `plugin.json`), read once: they do not change while
 * the process runs, and a launch copies them into every session's plugin.
 */
const shippedTexts = new Map<string, string>()
function shipped(file: string): string {
  let text = shippedTexts.get(file)
  if (text === undefined) {
    text = readFileSync(file, 'utf8')
    shippedTexts.set(file, text)
  }
  return text
}

/**
 * Write `text` into `file` at `mode`, unless it already holds exactly that at that mode: a file at another mode
 * reads as not there, so it is written again. Asynchronous, off the way to any answer. True when it was written.
 */
async function putFile(file: string, text: string, mode: number): Promise<boolean> {
  try {
    if (((await stat(file)).mode & 0o777) === mode && (await readFile(file, 'utf8')) === text) return false
  } catch {
    /* Not there: written below. */
  }
  await writeFile(file, text, { mode })
  await chmod(file, mode)
  return true
}

/**
 * What a session's plugin folder is written with: the whole folder gathered in memory (`put`), stamped with one
 * hash of all of it (`stamp`), then each file written only when its bytes or mode change, its folders made 0700,
 * and — for a kept folder written again — everything this start did not write taken away (`sweep`), so the folder
 * holds what a new one would. A work machine's antivirus scans every file written; an unchanged kept folder is not
 * written at all.
 */
class PluginFiles {
  private readonly files = new Map<string, { text: string; mode: number }>()
  private readonly written = new Set<string>()

  put(path: string, text: string, mode: number): void {
    this.files.set(path, { text, mode })
  }

  /** One hash of every file, its path, mode and bytes, and of `beside` (what is written into the folder another way). */
  stamp(beside: string): string {
    const hash = createHash('sha256')
    for (const [path, { text, mode }] of [...this.files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) hash.update(`${path}\0${mode}\0${text.length}\0${text}\0`)
    hash.update(`\0${beside}`)
    return hash.digest('hex')
  }

  /** Write every file into `dir`, in the order put: the last one put is the last written. */
  async write(dir: string): Promise<void> {
    for (const [path, { text, mode }] of this.files) {
      const file = join(dir, path)
      await mkdir(join(file, '..'), { recursive: true, mode: 0o700 })
      await putFile(file, text, mode)
      this.written.add(path)
    }
  }

  /** Whether every file put is in `dir`: a folder whose stamp says it is whole may have lost files since (#174). */
  async whole(dir: string): Promise<boolean> {
    for (const path of this.files.keys()) if (!(await stat(join(dir, path)).then(() => true, () => false))) return false
    return true
  }

  /** A file written another way this start, kept by `sweep`. */
  kept(path: string): void {
    this.written.add(path)
  }

  /** Take away every file and folder in `dir` this start did not write, but `keep`. */
  async sweep(dir: string, keep: readonly string[]): Promise<void> {
    const kept = new Set([...this.written, ...keep, STAMP_FILE].map((path) => join(dir, path)))
    const walk = async (at: string): Promise<boolean> => {
      let left = false
      for (const entry of await readdir(at, { withFileTypes: true })) {
        const path = join(at, entry.name)
        if (entry.isDirectory() && (await walk(path))) left = true
        else if (entry.isDirectory()) await rm(path, { recursive: true, force: true })
        else if (kept.has(path)) left = true
        else await rm(path, { force: true })
      }
      return left
    }
    await walk(dir)
  }
}

/** Where a session's plugin lists the skills the session has (`heldSkills`): beside `.claude-plugin`, never read by Claude Code. */
export const HELD_FILE = 'held-skills.json'

/**
 * The skills a session started with this plugin has — every one put in it, and every one it left out
 * because the person installed it at the same version — for its notes (`holds`, protocol 2.44.0), so
 * they never claim a skill it lacks. Null when the plugin is gone or older than this list: unknown.
 */
export function heldSkills(plugin: string | null | undefined): string[] | null {
  if (!plugin) return null
  /* Written by this process: known without reading. A kept folder of an earlier process is read once, then known. */
  const known = heldBy.get(plugin)
  if (known) return [...known]
  try {
    const said = JSON.parse(readFileSync(join(plugin, HELD_FILE), 'utf8')) as unknown
    if (!Array.isArray(said)) return null
    const list = said.filter((name): name is string => typeof name === 'string').slice(0, 256)
    heldBy.set(plugin, list)
    return [...list]
  } catch {
    return null
  }
}

/** This module as a skill's needs are judged against it: its own manifest. */
function selfManifest(): ProvidingManifest {
  return MANIFEST as unknown as ProvidingManifest
}

/** The script a session's context hooks run, copied into its plugin (see `context.sh`). */
export const CONTEXT_SCRIPT = join(import.meta.dirname, 'context.sh')

/** The script a session's status line runs, copied into its plugin beside `context.sh` (see `statusline.sh`). */
export const STATUS_SCRIPT = join(import.meta.dirname, 'statusline.sh')
const STATUS_FILE = 'statusline.sh'

/** The line `statusline.sh` prints when the person has no status line of their own (see `statusline-line.mjs`). */
export const LINE_SCRIPT = join(import.meta.dirname, 'statusline-line.mjs')
const LINE_FILE = 'statusline-line.mjs'

/** Where a session's status line script is in its plugin folder. */
export const statusScriptIn = (dir: string): string => join(dir, STATUS_FILE)

/**
 * Give a session's plugin the person's own status line command, for `statusline.sh` to run first
 * and print unchanged — or take it away (`null`). 0600, beside the token. Never throws: a plugin
 * that cannot be written to is one whose status line prints nothing of theirs, and false says so.
 */
export async function writeOwnStatusLine(dir: string, own: string | null): Promise<boolean> {
  try {
    const file = join(dir, 'kehikot', 'statusline')
    if (own === null) await rm(file, { force: true })
    else await putFile(file, own, 0o600)
    return true
  } catch {
    return false
  }
}

/**
 * Have `statusline.sh` print this module's own line when the person has none (`runtime`: the
 * program that runs `statusline-line.mjs`, this module's own) — or not (`null`). 0600, beside the
 * token; written at every start and wake, so a woken session follows the setting as it is now.
 * Never throws: false says it could not be written.
 */
export async function writeComposer(dir: string, runtime: string | null): Promise<boolean> {
  try {
    const file = join(dir, 'kehikot', 'compose')
    if (runtime === null) await rm(file, { force: true })
    else await putFile(file, runtime, 0o600)
    return true
  } catch {
    return false
  }
}

/** The events a session is told of its place at: its start (any kind), each prompt, each subagent's start (protocol 2.61.0), and between its tool calls (#558). */
export const CONTEXT_EVENTS = ['SessionStart', 'UserPromptSubmit', 'SubagentStart', 'PostToolUse'] as const

/** The script a session's Bash commands are held to the placed modules' guards by (see `guard.sh`, guards.ts). */
export const GUARD_SCRIPT = join(import.meta.dirname, 'guard.sh')

/**
 * The plugin's hooks (`hooks/hooks.json`): `context.sh` at a session's start and at each prompt,
 * from the plugin's own folder. Beside it, in `kehikot/`, 0600: the session's token, the origin
 * this module serves on now, and where its registration is.
 */
function writeContextHooks(files: PluginFiles, token: string, registration: string, stable: string | null): void {
  const command = (event: string) => `/bin/sh "\${CLAUDE_PLUGIN_ROOT}/context.sh" ${event}`
  const hooks: Record<string, unknown[]> = Object.fromEntries(CONTEXT_EVENTS.map((event) => [event, [{ hooks: [{ type: 'command', command: command(event), timeout: 10 }] }]]))
  /* Every Bash command and file edit, the session's own and its subagents', held to the guards of the modules placed on its kehikko (protocol 2.61.0; edits 2.78.0). */
  hooks.PreToolUse = [{ matcher: GUARD_MATCHER, hooks: [{ type: 'command', command: '/bin/sh "${CLAUDE_PLUGIN_ROOT}/guard.sh" PreToolUse', timeout: GUARD_TIMEOUT }] }]
  /* A permission question is up: what it asks, so a run nobody watches (one in the background) says in the Inbox what it waits for. */
  hooks.PermissionRequest = [{ hooks: [{ type: 'command', command: command('PermissionRequest'), timeout: 10 }] }]
  files.put(join('hooks', 'hooks.json'), `${JSON.stringify({ hooks }, null, 2)}\n`, 0o600)
  files.put('context.sh', shipped(CONTEXT_SCRIPT), 0o700)
  files.put('guard.sh', shipped(GUARD_SCRIPT), 0o700)
  files.put(STATUS_FILE, shipped(STATUS_SCRIPT), 0o700)
  files.put(LINE_FILE, shipped(LINE_SCRIPT), 0o600)
  files.put(join('kehikot', 'token'), token, 0o600)
  files.put(join('kehikot', 'origin'), served, 0o600)
  files.put(join('kehikot', 'registration'), registration, 0o600)
  /* Kehikot's stable address for this module (restarted.ts): asked first by the hooks, so a module that came back on another port is found through the host. A kept folder's older one goes with the sweep. */
  if (stable) files.put(join('kehikot', 'stable'), stable, 0o600)
}

/** Where a session's plugin keeps what `guard.sh` prints when Kehikot does not answer. */
export const UNGUARDED_FILE = join('kehikot', 'unguarded')

/**
 * Write what `guard.sh` prints when Kehikot does not answer into a session's plugin, 0600, beside its
 * token — at its start and again whenever the work queue the host names changes. A folder without
 * its `kehikot/` is not a session's and is left alone. Never throws: false says it was not written.
 */
export async function writeUnguarded(dir: string, line: string): Promise<boolean> {
  const file = join(dir, UNGUARDED_FILE)
  try {
    if ((await readFile(file, 'utf8').catch(() => null)) === line) return true
    /* To a temporary file and renamed, as `guard.sh` may be reading it. */
    const temporary = `${file}.${process.pid}.tmp`
    await writeFile(temporary, line, { mode: 0o600 })
    await rename(temporary, file)
    return true
  } catch {
    return false
  }
}

/**
 * How long Claude Code lets `guard.sh` run, in seconds: it waits up to 20 for Kehikot to come back
 * from a restart before letting a command through unguarded (see guard.sh), and a hook that runs out
 * of time is skipped — the very thing the wait is for.
 */
export const GUARD_TIMEOUT = 30

/** Remove a session's plugin folder. Never throws. */
export function removePlugin(dir: string | null): void {
  if (!dir) return
  heldBy.delete(dir)
  try {
    rmSync(dir, { recursive: true, force: true })
  } catch {
    /* Gone already. */
  }
}

/** Whether a process by this id is running (and is this user's to ask about). */
function alive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 1) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as { code?: string }).code === 'EPERM'
  }
}

/** How old a plugin folder with no process named in it must be before it is taken for left behind. */
const UNCLAIMED = 60 * 60_000

/**
 * Remove the plugin folders a process that stopped without ending its sessions left behind: those
 * whose `kehikot/pid` names no running process (or names none and are an hour old). Another
 * process's live folders are left alone. Returns how many went. Never throws.
 */
export function sweepKits(base?: string): number {
  const root = configDirOf(base)
  let names: string[] = []
  try {
    names = readdirSync(root).filter((one) => one.startsWith('plugin-'))
  } catch {
    return 0
  }
  let gone = 0
  for (const name of names) {
    const dir = join(root, name)
    let pid = NaN
    try {
      pid = Number(readFileSync(join(dir, 'kehikot', 'pid'), 'utf8').trim())
    } catch {
      /* None written. */
    }
    if (Number.isSafeInteger(pid) && pid > 1) {
      if (alive(pid)) continue
    } else {
      try {
        if (Date.now() - statSync(dir).mtimeMs < UNCLAIMED) continue
      } catch {
        continue
      }
    }
    removePlugin(dir)
    gone += 1
  }
  return gone
}
