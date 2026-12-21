import { realpathSync } from 'node:fs'
import { open, readdir, realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { settledTop, type Lineage } from 'kehikot-agent-kit/serve/top'
import { configDir } from './programDiscovery.ts'
import { type Recorded } from './programTypes.ts'

/**
 * The folder Claude Code keeps one project's sessions in.
 *
 * `<config>/projects/<the folder's path with everything but letters and
 * digits turned into dashes>/<session id>.jsonl`. The naming is Claude Code's
 * business and not a contract, so both spellings of the folder are tried —
 * as the host said it, and resolved, since the program names the folder
 * after the directory it finds itself in and `/tmp` is `/private/tmp` there.
 */
export function recordDirs(projectPath: string, env: NodeJS.ProcessEnv = process.env): string[] {
  let real: string | null = null
  try {
    real = realpathSync(projectPath)
  } catch {
    /* Not there. The spelling given is the only one there is. */
  }
  return dirsOf(projectPath, real, env)
}

/** `recordDirs`, for a caller that can wait: the folder resolved without holding this process's one thread. */
export async function recordDirsLater(projectPath: string, env: NodeJS.ProcessEnv = process.env): Promise<string[]> {
  return dirsOf(projectPath, await realpath(projectPath).catch(() => null), env)
}

function dirsOf(projectPath: string, real: string | null, env: NodeJS.ProcessEnv): string[] {
  const spellings = real && real !== projectPath ? [projectPath, real] : [projectPath]
  return spellings.map((one) => join(configDir(env), 'projects', one.replace(/[^a-zA-Z0-9]/g, '-')))
}

/** Enough of the head of a record to hold the first prompt, whatever is written above it. */
const HEAD_BYTES = 256 * 1024
/** How much of a first prompt is a label. */
export const LABEL_CHARS = 80

/**
 * The first line of the first thing a person said, out of the head of a record.
 *
 * This is the ONLY content of a transcript this module ever reads, and it is
 * read to tell one session from another in a list. Rows that are not a
 * person's words are stepped over: sidechains, meta rows, and the wrapped
 * rows a slash command leaves (`<command-name>…`, `<local-command-stdout>…`).
 */
export function firstPrompt(head: string): string {
  for (const line of head.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) continue
    let row: { type?: string; isSidechain?: boolean; isMeta?: boolean; message?: { content?: unknown } }
    try {
      row = JSON.parse(trimmed)
    } catch {
      /* The slice ended mid-line. */
      continue
    }
    if (row.type !== 'user' || row.isSidechain || row.isMeta) continue
    const content = row.message?.content
    const text =
      typeof content === 'string'
        ? content
        : Array.isArray(content)
          ? content
              .map((block: unknown) =>
                typeof block === 'object' && block !== null && (block as { type?: string }).type === 'text'
                  ? String((block as { text?: unknown }).text ?? '')
                  : '',
              )
              .find((one) => one.trim() && !one.trimStart().startsWith('<')) ?? ''
          : ''
    const first = text.split('\n').map((one) => one.trim()).find(Boolean) ?? ''
    if (!first || first.startsWith('<')) continue
    return first.length > LABEL_CHARS ? `${first.slice(0, LABEL_CHARS - 1).trimEnd()}…` : first
  }
  return ''
}

/** How much of the end of a record is read for what Claude Code keeps appending: titles, the last prompt, PRs, continuations. */
const TAIL_BYTES = 1024 * 1024
/** How much of a title or a last prompt is kept. */
const TITLE_CHARS = 120

/** One line, cut short. */
export const line = (text: unknown, most: number): string => {
  const first = typeof text === 'string' ? (text.split('\n').map((one) => one.trim()).find(Boolean) ?? '') : ''
  return first.length > most ? `${first.slice(0, most - 1).trimEnd()}…` : first
}

export interface Tail {
  /** The name given with `--name` or `/rename`, the latest. */
  name: string
  /** The title Claude Code wrote, the latest. */
  title: string
  lastPrompt: string
  prs: { number: number; url: string }[]
  next: string[]
}

/**
 * What Claude Code appends to a record as the conversation goes on, read out
 * of the end of one. Each of these rows is written again and again, so the
 * last of each kind is the one that holds. Only these kinds are parsed, and
 * nothing of the conversation itself is read:
 *
 *     { "type": "agent-name",   "agentName": "…" }
 *     { "type": "custom-title", "customTitle": "…" }
 *     { "type": "ai-title",     "aiTitle": "…" }
 *     { "type": "last-prompt",  "lastPrompt": "…" }
 *     { "type": "pr-link",      "prNumber": "123", "prUrl": "https://github.com/…/pull/123" }
 *     { "type": "continued-in", "continuedInSessionId": "<uuid>" }
 *
 * Measured on 2.1.303: a resumed conversation is carried on under a new id,
 * and the old record gets `continued-in` naming it — once per resume, so a
 * conversation resumed three times from its old id has three.
 */
export function tailOf(text: string): Tail {
  const out: Tail = { name: '', title: '', lastPrompt: '', prs: [], next: [] }
  let custom = ''
  for (const raw of text.split('\n')) {
    if (!raw.includes('"type":"') || !/"type":"(agent-name|custom-title|ai-title|last-prompt|pr-link|continued-in)"/.test(raw)) continue
    let row: Record<string, unknown>
    try {
      row = JSON.parse(raw.trim())
    } catch {
      /* The slice began mid-line. */
      continue
    }
    if (row.type === 'agent-name' && line(row.agentName, TITLE_CHARS)) out.name = line(row.agentName, TITLE_CHARS)
    else if (row.type === 'custom-title' && line(row.customTitle, TITLE_CHARS)) custom = line(row.customTitle, TITLE_CHARS)
    else if (row.type === 'ai-title' && line(row.aiTitle, TITLE_CHARS)) out.title = line(row.aiTitle, TITLE_CHARS)
    else if (row.type === 'last-prompt' && line(row.lastPrompt, TITLE_CHARS)) out.lastPrompt = line(row.lastPrompt, TITLE_CHARS)
    else if (row.type === 'pr-link') {
      const number = Number(row.prNumber)
      const url = typeof row.prUrl === 'string' && /^https:\/\/[^\s"]+$/.test(row.prUrl) ? row.prUrl.slice(0, 300) : ''
      if (Number.isSafeInteger(number) && number > 0 && url) out.prs = [...out.prs.filter((one) => one.url !== url), { number, url }]
    } else if (row.type === 'continued-in' && typeof row.continuedInSessionId === 'string' && SESSION_ID.test(row.continuedInSessionId)) {
      out.next = [...out.next.filter((one) => one !== row.continuedInSessionId), row.continuedInSessionId]
    }
  }
  out.name ||= custom
  out.prs = out.prs.slice(-5)
  return out
}

/** How many branches of one record are kept. */
const BRANCHES_MOST = 16

/**
 * The git branches named by `gitBranch` on the rows of a slice of a record, oldest first, each once.
 * Claude Code writes the branch the session's folder was on into every message row. Read by that
 * field's spelling alone: nothing else of a row is parsed. `HEAD` (a detached checkout) is no branch.
 */
export function branchesIn(text: string): string[] {
  const out: string[] = []
  for (const found of text.matchAll(/"gitBranch":"((?:[^"\\\n]|\\.){1,400})"/g)) {
    let branch = ''
    try {
      branch = String(JSON.parse(`"${found[1]}"`))
    } catch {
      continue
    }
    branch = branch.trim()
    if (!branch || branch === 'HEAD' || /[\u0000-\u001f\u007f]/.test(branch)) continue
    const at = out.indexOf(branch)
    if (at >= 0) out.splice(at, 1)
    out.push(branch)
  }
  return out.slice(-BRANCHES_MOST)
}

/** What one record says, read once per version of it (its size and when it last changed). */
const read = new Map<string, { stamp: string; first: string; tail: Tail; branches: string[] }>()

/** The reads of a record under way, by file and version: whoever asks meanwhile is given the same one. */
const reading = new Map<string, Promise<{ first: string; tail: Tail; branches: string[] }>>()

/**
 * A turn of the event loop given back: what a listing does between one record and the next, so that a request
 * waiting meanwhile (`/healthz` among them) is answered between two records and not after all of them. Without it
 * the reads finish together and their parsing runs back to back as one hold of the thread: twenty listings at
 * once over 124 records held it 3.5 s (Jalez/kehikko-claude, "no longer answering" after a start).
 */
export const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

async function described(file: string, size: number, mtimeMs: number): Promise<{ first: string; tail: Tail; branches: string[] }> {
  const stamp = `${size}@${mtimeMs}`
  const known = read.get(file)
  if (known?.stamp === stamp) return known
  const key = `${file}\0${stamp}`
  const under = reading.get(key)
  if (under) return under
  const now = describe(file, size, stamp, known).finally(() => reading.delete(key))
  reading.set(key, now)
  return now
}

async function describe(file: string, size: number, stamp: string, known: { first: string } | undefined): Promise<{ first: string; tail: Tail; branches: string[] }> {
  let head = ''
  let end = ''
  try {
    const handle = await open(file, 'r')
    try {
      const buffer = Buffer.alloc(Math.min(HEAD_BYTES, size))
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
      head = buffer.subarray(0, bytesRead).toString('utf8')
      const from = Math.max(0, size - TAIL_BYTES)
      const tail = Buffer.alloc(size - from)
      const got = await handle.read(tail, 0, tail.length, from)
      end = tail.subarray(0, got.bytesRead).toString('utf8')
    } finally {
      await handle.close()
    }
  } catch {
    return { first: '', tail: tailOf(''), branches: [] }
  }
  /* Parsed in a turn of its own: the bytes of many records arrive together. */
  await turn()
  /* The first prompt never changes once written, so one found is kept across versions. */
  const first = known?.first || firstPrompt(head)
  /* In a short record the head and the tail are the same bytes: read once. */
  const branches = branchesIn(size <= HEAD_BYTES ? head : `${head}\n${end}`)
  const said = { stamp, first, tail: tailOf(end), branches }
  read.set(file, said)
  return said
}

/** A session id as Claude Code spells one: a UUID, which is also what `--session-id` insists on. */
export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const SESSION_FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/

/** One session's record, described, or null when it went away between being found and being read. */
async function recorded(id: string, file: string): Promise<Recorded | null> {
  try {
    const { mtimeMs, size } = await stat(file)
    const { first, tail, branches } = await described(file, size, mtimeMs)
    return {
      id,
      label: tail.name || tail.title || first,
      ...(tail.title ? { title: tail.title } : {}),
      firstPrompt: first,
      lastPrompt: tail.lastPrompt,
      prs: tail.prs,
      ...(branches.length ? { branches } : {}),
      next: tail.next.filter((one) => one !== id),
      lastActive: mtimeMs,
    }
  } catch {
    return null
  }
}

/** How many records one listing reads at once: each is up to `HEAD_BYTES + TAIL_BYTES` in memory while it is read. */
export const READ_AT_ONCE = 8

/** Each of `items` through `each`, at most `most` at once. */
async function inTurns<T>(items: readonly T[], most: number, each: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const worker = async () => {
    while (next < items.length) await each(items[next++]!)
  }
  await Promise.all(Array.from({ length: Math.min(most, items.length) }, worker))
}

/** The listings under way, by project and the ids asked for besides: whoever asks the same meanwhile is given the same one. */
const listing = new Map<string, Promise<Recorded[]>>()

/**
 * Every session this computer has a record of for the project, and `also`, newest first. One listing at a time
 * per question: a burst of asks (a host asking about every token at a start) is one read of the records, not one
 * read each.
 */
export function sessions(projectPath: string, also: readonly string[] = []): Promise<Recorded[]> {
  const key = `${projectPath}\0${[...also].sort().join(',')}`
  const under = listing.get(key)
  if (under) return under.then((list) => [...list])
  const now = listSessions(projectPath, also).finally(() => listing.delete(key))
  listing.set(key, now)
  return now
}

async function listSessions(projectPath: string, also: readonly string[]): Promise<Recorded[]> {
  const found = new Map<string, Recorded>()
  for (const dir of await recordDirsLater(projectPath)) {
    let names: string[] = []
    try {
      names = await readdir(dir)
    } catch {
      continue
    }
    await inTurns(names, READ_AT_ONCE, async (name) => {
      const id = SESSION_FILE.exec(name)?.[1]
      if (!id || found.has(id)) return
      const said = await recorded(id, join(dir, name))
      if (said) found.set(id, said)
    })
  }
  /* The ids the project's own record names that are not in its folder: a
     project whose folder was renamed or moved has its sessions under the
     folder Claude Code named after the old path. Found by id alone, with
     what they were carried on in (`next`), and nothing else of that folder. */
  const queue = also.filter((id) => SESSION_ID.test(id) && !found.has(id))
  const asked = new Set<string>(queue)
  while (queue.length && asked.size <= ELSEWHERE_MOST) {
    const id = queue.shift()!
    const file = await recordFile(projectPath, id)
    if (!file) continue
    const said = await recorded(id, file)
    if (!said) continue
    found.set(id, said)
    for (const next of said.next ?? []) {
      if (found.has(next) || asked.has(next)) continue
      asked.add(next)
      queue.push(next)
    }
  }
  return [...found.values()].sort((a, b) => b.lastActive - a.lastActive)
}

/** How many ids one listing looks for outside the project's own folder. */
const ELSEWHERE_MOST = 256

/**
 * Where Claude Code keeps the record of session `id` for this project:
 * in the project's own folder (`recordDirs`), and failing that in whichever
 * other folder under `<config>/projects/` holds `<id>.jsonl`.
 *
 * ## A project whose folder was renamed
 *
 * Claude Code names a project's folder after the project's path, so renaming
 * the project leaves every earlier session under the old name, and the
 * project's own folder (the new name) has none of them. The session ids are
 * still the project's — its `.kehikot/claude/places.json` came along with it —
 * so a session is looked for by its id, in every project folder, by FILE
 * NAME only: one listing of `<config>/projects/` and one `stat` per folder,
 * and no transcript is opened to look. A session id is a random UUID, so the
 * file it names is that session's wherever it is.
 *
 * `claude --resume <id>` finds such a record from the new folder too
 * (checked against Claude Code 2.1.303 with a scratch `CLAUDE_CONFIG_DIR`):
 * it loads the conversation and goes on writing it in the old folder, which
 * is why the lookup keeps finding it there.
 *
 * Kept: where an id was found (until that file is gone), and for a short
 * while that it was not found anywhere, so a list with a dozen missing ids
 * does not sweep the folder a dozen times a second.
 */
export async function recordFile(projectPath: string, id: string, env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  if (!SESSION_ID.test(id)) return null
  for (const dir of await recordDirsLater(projectPath, env)) {
    const file = join(dir, `${id}.jsonl`)
    if (await isFile(file)) return file
  }
  return elsewhere(id, env)
}

/** How long "no record of that id anywhere" is believed before the folders are looked through again. */
const NOWHERE_MS = 10_000
const whereFound = new Map<string, string>()
const nowhere = new Map<string, number>()

async function isFile(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile()
  } catch {
    return false
  }
}

async function elsewhere(id: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  const root = join(configDir(env), 'projects')
  const key = `${root}\0${id}`
  const known = whereFound.get(key)
  if (known && (await isFile(known))) return known
  whereFound.delete(key)
  const missed = nowhere.get(key)
  if (missed !== undefined && Date.now() - missed < NOWHERE_MS) return null
  let folders: string[] = []
  try {
    folders = await readdir(root)
  } catch {
    folders = []
  }
  for (const folder of folders) {
    const file = join(root, folder, `${id}.jsonl`)
    if (await isFile(file)) {
      whereFound.set(key, file)
      nowhere.delete(key)
      return file
    }
  }
  nowhere.set(key, Date.now())
  return null
}

/**
 * Where a conversation is now, from an id it was once under.
 *
 * Every session `id` was carried on in, and theirs, is a candidate (`next`,
 * followed until it ends). Of those, one a process is holding right now
 * (`live`) is where the conversation is; otherwise the one that last grew.
 * An id that was never carried on anywhere is its own answer. Only sessions
 * this computer has a record of are followed to.
 */
export function headOf(id: string, held: ReadonlyMap<string, Recorded>, live: ReadonlySet<string> = new Set()): string {
  const seen = new Set<string>([id])
  const queue = [id]
  while (queue.length && seen.size < 256) {
    for (const next of held.get(queue.shift()!)?.next ?? []) {
      if (seen.has(next) || !held.has(next)) continue
      seen.add(next)
      queue.push(next)
    }
  }
  if (seen.size === 1) return id
  const all = [...seen].filter((one) => held.has(one))
  const running = all.filter((one) => live.has(one))
  const among = running.length ? running : all
  return among.reduce((best, one) => ((held.get(one)?.lastActive ?? 0) > (held.get(best)?.lastActive ?? 0) ? one : best), among[0] ?? id)
}

/**
 * Whose conversation a recorded id is, for the kit's sub-agent rule (`kehikot-agent-kit/serve/top`): Claude
 * Code's sub-agents run inside their parent's session and share its id, so every id with a record is a
 * top-level conversation, and one without is none.
 */
export async function lineageOf(projectPath: string, id: string): Promise<Lineage | null | undefined> {
  return (await recordFile(projectPath, id)) ? null : undefined
}

/** The conversation `id` is, once Claude Code has a record of it: its top-level conversation (the kit's rule), never a sub-agent's. */
export async function settled(projectPath: string, id: string): Promise<string | null> {
  return settledTop(id, (one) => lineageOf(projectPath, one))
}
