import { randomBytes } from 'node:crypto'
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { forgetKept, readKept, readKeptAsync, writeKept } from './keptTexts.ts'
import { ID } from './manifest.ts'
import { PLACE_TOKEN } from './record.ts'
import { loopbackOrigin, doorConfigProblems, doorUrl, HOST_DOOR_MODULE, keptFolderName, launchHeaders, legacyKeptFolderName, startingHost, tokenOnDoor } from 'kehikot-module-protocol/serve'
import { sessionDoors, type SessionDoor, configRemover, onStartingHost, type HostPlace as FullPlace } from 'kehikot-agent-kit/serve/host-place'
export { hostChangesOf, kehikkoSkillsOf, onStartingHost, type DoorsAsked, type ModuleOn, type SessionDoor } from 'kehikot-agent-kit/serve/host-place'

/**
 * A session's Kehikot doors, each carrying its place (protocol 2.4.0).
 *
 * When this module starts or resumes a conversation it asks the host for the
 * doors the session should have — the host's own and those of the modules on
 * the place's kehikko — with the conversation's token on every URL
 * (`?kehikot-place=<token>`), and hands them to Claude Code for that one
 * process with `--mcp-config <file>`. Every door the session calls then knows
 * which conversation is calling, and answers from this module's record of it
 * (`/api/kehikot/place`), whatever the person has switched the screen to.
 *
 * ## Why a file, and why it is safe
 *
 * The token is not a credential — it names a record and grants nothing a call
 * could not do by naming the place — but it is not put on a command line,
 * which every process on the machine can list. The file is written 0600 in a
 * 0700 folder of this user's temporary directory, holds the doors and nothing
 * else, and is removed when the session's process ends.
 *
 * ## The names
 *
 * Each door goes under the name the person's agent config ALREADY uses for it
 * (the host reads that), so the session's entry replaces theirs by name — no
 * second copy of the same tools — and the person's other servers are kept:
 * `--strict-mcp-config` is never passed. A door the person never connected is
 * added under the name the container's plug would give it.
 */

/** The name this module's own door goes under in a session's config when the host did not hand it (`withOwnDoor`): the one the notes name. */
export const OWN_DOOR = 'kehikko-claude'
const { withOwnDoor, hostOrigins, launchKey, hostDoors, hostPlace: lookup } = sessionDoors(ID, OWN_DOOR, () => process.env)
export const removeConfig = configRemover(rmSync)
export const freshToken = (): string => randomBytes(32).toString('base64url')

export { withOwnDoor, hostOrigins, launchKey, hostDoors }

/** This module loads skills through its plugin and does not expose everywhere skills. */
export type HostPlace = Omit<FullPlace, 'everywhere'>
export async function hostPlace(...args: Parameters<typeof lookup>): Promise<HostPlace | null> {
  const place = await lookup(...args)
  if (!place) return null
  const { everywhere: _unused, ...result } = place
  return result
}

/**
 * The doors a session was handed, as the protocol's `doorCarriesPlace` reads them: a kept doors file
 * names no module, so a door at this module's stable address (`/m/<id>/`) or at its own port is this
 * module's.
 */
export function handedDoors(doors: readonly SessionDoor[], port: number | null): { name: string; url: string; module?: string }[] {
  return doors.map((door) => {
    if (door.module) return { name: door.name, url: door.url, module: door.module }
    try {
      const url = new URL(door.url)
      const ours = url.pathname.startsWith(`/m/${ID}/`) || url.pathname.startsWith(`/m/${ID}@`) || (port !== null && url.port === String(port) && url.pathname === '/mcp')
      return { name: door.name, url: door.url, ...(ours ? { module: ID } : {}) }
    } catch {
      return { name: door.name, url: door.url }
    }
  })
}

/**
 * The JSON Claude Code reads with `--mcp-config`: one server per door, each carrying the launch key
 * (protocol 2.148.0) as its `Authorization` header when this module was started with one. Written as
 * it is, not as `${KEHIKOT_LAUNCH_SECRET}`: Claude Code documents expanding variables in `.mcp.json`
 * only, not in a `--mcp-config` file (code.claude.com/docs/en/mcp). The file holding it is 0600 in a
 * 0700 folder of this user's (`writeConfig`, `writeKeptConfig`), the same protection as the host's own
 * key file. Without a key (an older host) the doors are as they were.
 */
export function mcpConfig(doors: readonly SessionDoor[], secret: string | null = launchKey()): string {
  const headers = launchHeaders(secret)
  return JSON.stringify({
    mcpServers: Object.fromEntries(
      doors.map((door) => [door.name, { type: door.transport === 'sse' ? 'sse' : 'http', url: door.url, ...(secret ? { headers: { Authorization: headers.authorization } } : {}) }]),
    ),
  })
}

/** Where the files are kept: this user's temporary folder, readable by this user alone. */
export function configDirOf(base = tmpdir()): string {
  return join(base, `kehikot-claude-${process.getuid?.() ?? 'user'}`)
}

/** Write a session's config, 0600, and say where. */
export async function writeConfig(doors: readonly SessionDoor[], base = tmpdir()): Promise<string> {
  const dir = configDirOf(base)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await chmod(dir, 0o700)
  const file = join(dir, `${randomBytes(9).toString('base64url')}.json`)
  await writeFile(file, mcpConfig(doors), { mode: 0o600, flag: 'wx' })
  return file
}

/**
 * The folder a BACKGROUND conversation's files are kept in — its doors file and its plugin folder —
 * for as long as it may be woken: Claude Code keeps the paths it was started with as the session's
 * saved options and reads them again whenever the session is woken (see "The background" in
 * program.ts), so they are at the same place every time. Named after the conversation's token,
 * hashed, so the folder's name says nothing a door would take. Rewritten before every start or
 * wake, so what it holds is the doors of now; never removed while the conversation can be woken —
 * only by `sweepKept`, long after it was last written.
 */
export function keptDirOf(token: string, base = tmpdir(), host: string | null = startingHost()): string {
  const fresh = join(configDirOf(base), keptFolderName(token, host))
  if (!host) return fresh
  /* Which folder a token's is, once found, stays its folder: asked at every hook of the session, it is not looked for again. */
  const asked = `${fresh}\n${host}`
  const known = keptDirs.get(asked)
  if (known) return known
  const legacy = join(configDirOf(base), legacyKeptFolderName(token))
  if (existsSync(fresh)) keptDirs.set(asked, fresh)
  else if (existsSync(legacy) && keptOwner(legacy) === host) {
    keptDirs.set(asked, legacy)
    return legacy
  }
  return fresh
}

/** The kept folder each token was found to have (`keptDirOf`); let go when the folders are swept. */
const keptDirs = new Map<string, string>()

/**
 * The folder a conversation started before 2.95.0 was kept in (named by its token alone), when it
 * is there. Its saved options name it: a woken conversation reads its files from there, so a
 * conversation this module holds keeps using it once it is claimed for this host (`claimKept`).
 */
export function legacyKeptDirOf(token: string, base = tmpdir()): string | null {
  const legacy = join(configDirOf(base), legacyKeptFolderName(token))
  return existsSync(legacy) ? legacy : null
}

/** The host a kept folder belongs to (`owner.json`), or null for one nobody claimed. */
export function keptOwner(dir: string): string | null {
  try {
    const said = JSON.parse(readKept(join(dir, 'owner.json')) ?? '') as { host?: unknown }
    return typeof said.host === 'string' ? said.host : null
  } catch {
    return null
  }
}

/** Claim a kept folder for a host (`owner.json`, 0600). */
export async function writeKeptOwner(dir: string, host: string): Promise<void> {
  await writeKept(join(dir, 'owner.json'), JSON.stringify({ host }))
}

/**
 * Whether a kept folder from before 2.95.0 is this host's conversation, to be claimed: claimed for
 * this host already; or claimed by nobody and either started in this very project (its `place.json`)
 * or naming doors only on hosts that are gone (`answers` says no for every one), which is a folder
 * another host's copy of this module wrote over and left. A folder claimed by another host that
 * still answers is that host's, and is left.
 */
export async function claimable(dir: string, projectPath: string, host: string, answers: (origin: string) => Promise<boolean>): Promise<boolean> {
  const owner = keptOwner(dir)
  if (owner === host) return true
  if (owner) return !(await answers(owner))
  if (keptPlace(dir)?.projectPath === projectPath) return true
  const origins = [...new Set(keptDoors(dir).flatMap((door) => { try { return [new URL(door.url).origin] } catch { return [] } }))].filter((origin) => origin !== host)
  if (!origins.length) return false
  for (const origin of origins) if (await answers(origin)) return false
  return true
}

/** Whether anything answers at an origin, within a moment: a host that is gone refuses the connection. */
export async function answersAt(origin: string, options: { fetch?: typeof fetch; timeoutMs?: number } = {}): Promise<boolean> {
  try {
    await (options.fetch ?? fetch)(`${origin}/`, { method: 'HEAD', signal: AbortSignal.timeout(options.timeoutMs ?? 700) })
    return true
  } catch {
    return false
  }
}

/** What in a kept doors file is not on the starting host's stable address (`doorConfigProblems`, protocol 2.95.0); empty when it all is, or there is none. */
export function keptProblems(dir: string, host: string): string[] {
  try {
    return doorConfigProblems(JSON.parse(readKept(join(dir, 'mcp.json')) ?? ''), host)
  } catch {
    return []
  }
}

/** The place token a kept doors file carries, or null. */
export function keptToken(dir: string): string | null {
  for (const door of keptDoors(dir)) {
    const token = tokenOnDoor(door.url)
    if (token && PLACE_TOKEN.test(token)) return token
  }
  return null
}

/** Write a background conversation's doors file in its kept folder, replacing what was there. */
export async function writeKeptConfig(doors: readonly SessionDoor[], dir: string): Promise<string> {
  const file = join(dir, 'mcp.json')
  const text = mcpConfig(doors)
  /* Written now, not later: the conversation is started with this path as soon as this answers. Not written when it holds this already. */
  if ((await readKeptAsync(file)) !== text) await writeKept(file, text)
  return file
}

/** The doors a conversation was last handed, as its kept doors file says; empty when there is none. */
export function keptDoors(dir: string): SessionDoor[] {
  return doorsIn(readKept(join(dir, 'mcp.json')))
}

/** `keptDoors`, read without holding the thread: for a start, which a person or a restart waits on. */
export async function keptDoorsRead(dir: string): Promise<SessionDoor[]> {
  return doorsIn(await readKeptAsync(join(dir, 'mcp.json')))
}

function doorsIn(text: string | null): SessionDoor[] {
  try {
    const said = JSON.parse(text ?? '') as { mcpServers?: Record<string, { type?: unknown; url?: unknown }> }
    return Object.entries(said.mcpServers ?? {}).flatMap(([name, one]) =>
      typeof one?.url === 'string' ? [{ module: '', name, url: one.url, transport: one.type === 'sse' ? ('sse' as const) : ('http' as const) }] : [],
    )
  } catch {
    return []
  }
}

/**
 * The doors a conversation starts with when the host did not hand any in time (Jalez/kehikko#691): the last ones it was
 * handed (its kept doors file), on the starting host's stable address, with this module's own and the host's own —
 * every one carrying its token. Never none: a conversation started with no Kehikot door of its own falls back to the
 * person's saved entries, which carry no token, and is not known as a session. The addresses are stable (protocol
 * 2.95.0), so they answer as soon as the host does; the next natural ask of the host (a hook, a start) keeps what it
 * hands from then on (`keepHanded`). No starting host (run by hand): the kept doors as they are, or null.
 */
export function lastHanded(kept: readonly SessionDoor[], host: string | null, token: string): SessionDoor[] | null {
  /* A kept file names no module: the host's own door is the one under its name. */
  const named = kept.map((door) => (door.module || door.name !== HOST_DOOR_MODULE ? door : { ...door, module: HOST_DOOR_MODULE }))
  if (!host || !loopbackOrigin(host) || !PLACE_TOKEN.test(token)) return named.length ? named : null
  const stable = onStartingHost(named, host, token)
  const hosts = stable.some((door) => door.module === HOST_DOOR_MODULE || door.name === HOST_DOOR_MODULE)
    ? stable
    : [{ module: HOST_DOOR_MODULE, name: HOST_DOOR_MODULE, url: doorUrl(host, HOST_DOOR_MODULE, token), transport: 'http' as const }, ...stable]
  return withOwnDoor(hosts, host, token)
}

/** How long a kept folder nothing has written to is left: two weeks. */
export const KEPT_FOR = 14 * 24 * 60 * 60_000

/** How old a kept folder that holds no file at all must be before it goes: one being made has none for a moment. */
export const EMPTY_FOR = 60 * 60_000

/** Whether there is a file anywhere under `dir`. */
function holdsFile(dir: string): boolean {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) return true
    if (holdsFile(join(dir, entry.name))) return true
  }
  return false
}

/**
 * Remove the kept folders nothing has written to for `olderThan`, and those that hold no file at all any more —
 * emptied by the system's nightly clean of the temporary folder (`keepFresh` in skills.ts), whose every taking
 * made the folder look written to, so none of them was ever old enough (Jalez/kehikko-claude#174). A folder in
 * use is kept new by its session's hooks and by this process (`keepFresh`), so it is never one of these. A
 * conversation woken later is written a whole folder again. Never throws.
 */
export function sweepKept(base = tmpdir(), olderThan = KEPT_FOR, now = Date.now()): number {
  const root = configDirOf(base)
  let names: string[] = []
  try {
    names = readdirSync(root)
  } catch {
    return 0
  }
  let swept = 0
  for (const name of names) {
    if (!/^session-[0-9a-f]{24}$/.test(name)) continue
    try {
      const age = now - statSync(join(root, name)).mtimeMs
      if (age < olderThan && (age < EMPTY_FOR || holdsFile(join(root, name)))) continue
      rmSync(join(root, name), { recursive: true, force: true })
      forgetKept(join(root, name))
      for (const [asked, dir] of keptDirs) if (dir === join(root, name)) keptDirs.delete(asked)
      swept += 1
    } catch {
      /* Gone already. */
    }
  }
  return swept
}

/**
 * Where a conversation was started, kept beside its doors (`place.json` in its kept folder): what
 * `context.ts` reads to know which place a session's hook speaks from when this process did not
 * start it — a background conversation outlives the process that started it. The place by its
 * key, with the names a person knows it by.
 */
export interface KeptPlace {
  projectPath: string
  projectId: string | null
  key: string
  kehikkoName?: string
  partNames?: string[]
}

/** Write where a conversation was started into its kept folder, 0600. */
export async function writeKeptPlace(dir: string, kept: KeptPlace): Promise<void> {
  await writeKept(join(dir, 'place.json'), JSON.stringify(kept))
}

/** Where a conversation was started, as its kept folder says; null when it says nothing readable. */
export function keptPlace(dir: string): KeptPlace | null {
  try {
    const said = JSON.parse(readKept(join(dir, 'place.json')) ?? '') as Partial<KeptPlace>
    if (typeof said.projectPath !== 'string' || typeof said.key !== 'string') return null
    return {
      projectPath: said.projectPath,
      projectId: typeof said.projectId === 'string' ? said.projectId : null,
      key: said.key,
      ...(typeof said.kehikkoName === 'string' ? { kehikkoName: said.kehikkoName.slice(0, 120) } : {}),
      ...(Array.isArray(said.partNames) ? { partNames: said.partNames.filter((one): one is string => typeof one === 'string').map((one) => one.slice(0, 120)) } : {}),
    }
  } catch {
    return null
  }
}
