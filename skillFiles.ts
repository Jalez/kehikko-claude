import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { chmod, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** What a session's plugin folder holds, as one hash (`PluginFiles.stamp`): beside `.claude-plugin`, never read by Claude Code. */
export const STAMP_FILE = join('kehikot', 'contents')

/**
 * The files this module ships (the plugin's scripts and its `plugin.json`), read once: they do not change while
 * the process runs, and a launch copies them into every session's plugin.
 */
const shippedTexts = new Map<string, string>()
export function shipped(file: string): string {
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
export async function putFile(file: string, text: string, mode: number): Promise<boolean> {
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
export class PluginFiles {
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
