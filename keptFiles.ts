import { renameSync, watch, writeFileSync, readFileSync, type FSWatcher } from 'node:fs'
import { readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname } from 'node:path'

/**
 * Files of this module's that live in a project — the place record, the settings — held in memory as the one
 * thing that is true, and written to disk behind the person's back, never on the way to an answer.
 *
 * Why: the page's listing, every hook report and every launch read the record, and the record used to be read
 * from disk and parsed at the first read of every event, and written synchronously at the end of every event that
 * changed it. On a work computer with a few live sessions, many projects and an antivirus that scans every file
 * opened or changed, those reads and writes held this process's one thread for seconds at a time: the host saw the
 * module stop answering. Now:
 *
 * - **Read once.** A file is read the first time it is asked for (`read`, asynchronously, where the caller can
 *   wait; `readSync` only where a synchronous caller touches a file nothing read yet) and answered from memory from
 *   then on.
 * - **Again only when it changes outside.** A person may edit the file by hand, or remove it. The folder is watched
 *   (`fs.watch`, pushed, never polled); a change that is not this module's own write is read again, asynchronously.
 *   An unreadable file is held as unreadable (`error`) until it is fixed, never re-read on every ask.
 * - **Written later, once, whole.** A change is made in memory at once (`set`) and written after a short quiet
 *   (`QUIET_MS`): a burst of changes is one write. A write is a temporary file renamed over the old one, so a crash
 *   never leaves half a file, and one file's writes run one after another, never interleaved. A write of what the
 *   file already holds is no write. What is still to be written when the process exits is written then.
 *
 * Nothing here knows what is in a file: how it is parsed, written and made ready for (the folder, a `.gitignore`)
 * is the caller's (`KeptWays`).
 */

export type Kept<V> = { ok: true; value: V } | { ok: false; error: string }

const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'
const unreadable = (file: string): Kept<never> => ({ ok: false, error: 'Could not read ' + file + '. Check the folder and permissions before retrying.' })

export interface KeptWays<V> {
  /** The text as the caller's value. Throws for text that is not one. */
  parse(text: string): V
  /** What a file that is not there holds. */
  empty(): V
  /** What is written for `value`. */
  text(value: V): string
  /** The sentence for a file whose text does not parse. */
  unreadable(file: string): string
  /** Make the folder and anything else the write needs, and check it may be written; throws to refuse. Off the request path. */
  prepare(file: string): Promise<void>
  /** The same, synchronously: only when the process exits. */
  prepareSync(file: string): void
  /** A write that failed: said once, and the value is kept to be written with the next change. */
  failed(file: string, error: unknown): void
}

/** How long a file is left quiet before what changed is written: a burst of changes is one write. */
export const QUIET_MS = 25

interface Held<V> {
  kept: Kept<V>
  /** The text the file holds as far as this process knows: what it read or last wrote; null for no file. */
  disk: string | null
  /** The file as it was after this process last read or wrote it: an event that finds it so is this process's own. */
  stamp: string | null
  revision?: number
  dirty: boolean
  /** Why the last write failed; null once one has not. */
  failed: unknown
  timer: ReturnType<typeof setTimeout> | null
  /** Every write and reread of the file, one after another. */
  chain: Promise<void>
  watcher: FSWatcher | null
  rereadTimer: ReturnType<typeof setTimeout> | null
}

const stampOf = (info: { ino: number; size: number; mtimeMs: number }) => `${info.ino}:${info.size}:${info.mtimeMs}`

export class KeptFiles<V> {
  private readonly held = new Map<string, Held<V>>()
  private readonly loading = new Map<string, Promise<Kept<V>>>()
  private seq = 0
  /** How many times a text has been parsed, and files written: what tests hold to. */
  parses = 0
  writes = 0

  private readonly quietMs: number
  private readonly watching: boolean
  private readonly mode: number | undefined

  /**
   * `watch: false` for files nothing but this module writes (a session's kept files in this user's temporary
   * folder): no folder is watched. `mode`: what each file is written at.
   */
  constructor(
    private readonly ways: KeptWays<V>,
    options: { quietMs?: number; watch?: boolean; mode?: number } = {},
  ) {
    this.quietMs = options.quietMs ?? QUIET_MS
    this.watching = options.watch ?? true
    this.mode = options.mode
  }

  /** `set`, and the file written now: for a file another program reads as soon as this answers (a doors file). Throws when it could not be. */
  async setNow(file: string, value: V): Promise<void> {
    this.set(file, value)
    await this.written(file)
  }

  /** `file` on disk as it is held: a write that was waiting for the quiet made now, and every one under way finished. Throws when the last could not be made. */
  async written(file: string): Promise<void> {
    const held = this.held.get(file)
    if (!held) return
    if (held.timer) {
      clearTimeout(held.timer)
      held.timer = null
      held.chain = held.chain.then(() => this.write(file, held))
    }
    await held.chain
    if (held.failed !== null) throw new Error(`${file} could not be written: ${held.failed instanceof Error ? held.failed.message : String(held.failed)}`)
  }

  /** Let go of every file under `dir` (removed by this module): the next ask reads afresh. */
  forgetUnder(dir: string): void {
    for (const file of [...this.held.keys()]) if (file.startsWith(`${dir}/`)) this.forget(file)
  }

  /** What `file` holds, from memory; undefined when it has not been read. */
  peek(file: string): Kept<V> | undefined {
    return this.held.get(file)?.kept
  }

  /** What `file` holds, read from disk the first time (asynchronously) and from memory after. One read however many ask at once. */
  read(file: string): Promise<Kept<V>> {
    const known = this.held.get(file)
    if (known) return Promise.resolve(known.kept)
    const under = this.loading.get(file)
    if (under) return under
    const reading = (async () => {
      let text: string | null
      try {
        text = await readFile(file, 'utf8')
      } catch (error) {
        const newer = this.held.get(file)
        if (newer) return newer.kept
        if (!missing(error)) return unreadable(file)
        text = null
      }
      /* A synchronous read may have got there first: what it holds is newer than what was read here. */
      const there = this.held.get(file)
      if (there) return there.kept
      return this.adopt(file, text).kept
    })().finally(() => this.loading.delete(file))
    this.loading.set(file, reading)
    return reading
  }

  /**
   * What `file` holds, for a synchronous caller. From memory once read; read from disk synchronously only for the
   * first touch of a file nothing read yet (a caller that can wait calls `read` first).
   */
  readSync(file: string): Kept<V> {
    const known = this.held.get(file)
    if (known) return known.kept
    let text: string | null
    try {
      text = readFileSync(file, 'utf8')
    } catch (error) {
      if (!missing(error)) return unreadable(file)
      text = null
    }
    return this.adopt(file, text).kept
  }

  /** Attachment changes are visible only after the rename has succeeded.
   * Invalidate older asynchronous writes and reads before they can publish. */
  commit(file: string, value: V): void {
    const held = this.held.get(file) ?? this.adopt(file, null, false)
    const text = this.ways.text(value)
    if (text !== held.disk) {
      this.ways.prepareSync(file)
      const temporary = this.temporary(file)
      writeFileSync(temporary, text, this.mode === undefined ? {} : { mode: this.mode })
      renameSync(temporary, file)
      this.writes += 1
    }
    held.revision = (held.revision ?? 0) + 1
    held.disk = text
    held.kept = { ok: true, value }
    held.dirty = false
    held.failed = null
    if (!held.watcher) this.watch(file, held)
  }

  /** Make `value` what `file` holds, now, and write it after a quiet. The file must have been read (`read`, `readSync`). */
  set(file: string, value: V): void {
    const held = this.held.get(file) ?? this.adopt(file, null, false)
    held.kept = { ok: true, value }
    held.dirty = true
    if (held.timer) return
    held.timer = setTimeout(() => {
      held.timer = null
      held.chain = held.chain.then(() => this.write(file, held))
    }, this.quietMs)
    held.timer.unref?.()
  }

  /** Everything changed written now, and every write and reread under way finished. */
  async flush(): Promise<void> {
    for (const [file, held] of this.held) {
      if (!held.timer) continue
      clearTimeout(held.timer)
      held.timer = null
      held.chain = held.chain.then(() => this.write(file, held))
    }
    await Promise.all([...this.held.values()].map((held) => held.chain))
  }

  /** What is still to be written, written synchronously: when the process exits, and never else. */
  flushSync(): void {
    for (const [file, held] of this.held) {
      if (held.timer) clearTimeout(held.timer)
      held.timer = null
      if (!held.dirty || !held.kept.ok) continue
      held.dirty = false
      const text = this.ways.text(held.kept.value)
      if (text === held.disk) continue
      try {
        this.ways.prepareSync(file)
        const temporary = this.temporary(file)
        writeFileSync(temporary, text, this.mode === undefined ? {} : { mode: this.mode })
        renameSync(temporary, file)
        held.disk = text
      } catch (error) {
        this.ways.failed(file, error)
      }
    }
  }

  /** Read `file` again: what an outside change does (`watch`), and what a test that edited it by hand asks for. */
  reread(file: string): Promise<void> {
    const held = this.held.get(file)
    if (!held) return Promise.resolve()
    held.chain = held.chain.then(() => this.rereadNow(file, held))
    return held.chain
  }

  /** Let go of `file`: the next ask reads it afresh. */
  forget(file: string): void {
    const held = this.held.get(file)
    if (!held) return
    if (held.timer) clearTimeout(held.timer)
    if (held.rereadTimer) clearTimeout(held.rereadTimer)
    held.watcher?.close()
    this.held.delete(file)
  }

  private adopt(file: string, text: string | null, parse = true): Held<V> {
    const held: Held<V> = { kept: parse ? this.parsed(file, text) : { ok: true, value: this.ways.empty() }, disk: text, stamp: null, dirty: false, failed: null, timer: null, chain: Promise.resolve(), watcher: null, rereadTimer: null }
    this.held.set(file, held)
    this.watch(file, held)
    return held
  }

  private parsed(file: string, text: string | null): Kept<V> {
    if (text === null) return { ok: true, value: this.ways.empty() }
    this.parses += 1
    try {
      return { ok: true, value: this.ways.parse(text) }
    } catch {
      return { ok: false, error: this.ways.unreadable(file) }
    }
  }

  private temporary(file: string): string {
    this.seq += 1
    return `${file}.${process.pid}.${this.seq}.tmp`
  }

  private async write(file: string, held: Held<V>): Promise<void> {
    if (!held.dirty || !held.kept.ok) return
    held.dirty = false
    const text = this.ways.text(held.kept.value)
    /* No change, no write: a work machine's antivirus scans every file that changes. */
    if (text === held.disk) return
    const temporary = this.temporary(file)
    const revision = held.revision
    try {
      await this.ways.prepare(file)
      await writeFile(temporary, text, this.mode === undefined ? {} : { mode: this.mode })
      if (revision !== held.revision) {
        await unlink(temporary).catch(() => {})
        return
      }
      renameSync(temporary, file)
      held.disk = text
      held.failed = null
      this.writes += 1
      held.stamp = stampOf(await stat(file))
      if (!held.watcher) this.watch(file, held)
    } catch (error) {
      held.failed = error
      this.ways.failed(file, error)
      await unlink(temporary).catch(() => {})
    }
  }

  /** Push, never poll: the folder says when the file changed; this process's own writes are known by their stamp. */
  private watch(file: string, held: Held<V>): void {
    if (held.watcher || !this.watching) return
    const name = basename(file)
    try {
      held.watcher = watch(dirname(file), (_kind, changed) => {
        if (changed !== null && changed !== name) return
        if (held.rereadTimer) return
        held.rereadTimer = setTimeout(() => {
          held.rereadTimer = null
          void this.reread(file)
        }, this.quietMs)
        held.rereadTimer.unref?.()
      })
      held.watcher.unref?.()
      /* The folder removed (the project deleted or moved): let go, and the next ask finds out afresh. */
      held.watcher.on('error', () => this.forget(file))
    } catch {
      /* No folder yet: watched once this process has written the file. */
      held.watcher = null
    }
  }

  private async rereadNow(file: string, held: Held<V>): Promise<void> {
    if (this.held.get(file) !== held) return
    const revision = held.revision
    let info: { ino: number; size: number; mtimeMs: number } | null
    try {
      info = await stat(file)
    } catch {
      info = null
    }
    if (info && stampOf(info) === held.stamp) return
    /* A change made here and not yet written is newer than anything on disk: it is written over it. */
    if (held.dirty) return
    let text: string | null
    try {
      text = await readFile(file, 'utf8')
    } catch (error) {
      if (!missing(error)) {
        if (this.held.get(file) === held && !held.dirty && revision === held.revision) {
          held.stamp = null
          held.kept = unreadable(file)
        }
        return
      }
      text = null
    }
    if (this.held.get(file) !== held || held.dirty || revision !== held.revision) return
    held.stamp = info ? stampOf(info) : null
    if (text === held.disk && held.kept.ok) return
    held.disk = text
    held.kept = this.parsed(file, text)
  }
}
