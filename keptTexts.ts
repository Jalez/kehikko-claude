import { chmodSync, mkdirSync } from 'node:fs'
import { chmod, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'

import { KeptFiles } from './keptFiles.ts'

/**
 * The small files this module keeps for a session in this user's temporary folder — its doors file, where it was
 * started, which host claimed it (doorConfig.ts), what it was last told (context.ts) — 0600 in a 0700 folder, held
 * in memory the way the record is (`keptFiles.ts`). Nothing but this module writes them, so no folder is watched:
 * each is read once, and what this module writes is what it knows. A session's hook asks for them at every prompt
 * and between its tool calls, so none of that touches the disk on the way to an answer.
 */
const texts = new KeptFiles<string | null>(
  {
    parse: (text) => text,
    empty: () => null,
    text: (value) => value ?? '',
    unreadable: (file) => `${file} could not be read.`,
    prepare: async (file) => {
      await mkdir(dirname(file), { recursive: true, mode: 0o700 })
      await chmod(dirname(file), 0o700)
    },
    prepareSync: (file) => {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
      chmodSync(dirname(file), 0o700)
    },
    failed: (file, error) => console.error(`claude: ${file} could not be written: ${error instanceof Error ? error.message : String(error)}`),
  },
  { watch: false, mode: 0o600 },
)

process.on('exit', () => texts.flushSync())

/** What a kept file holds; null when there is none. From memory once read. */
export function readKept(file: string): string | null {
  const read = texts.readSync(file)
  return read.ok ? read.value : null
}

/** What a kept file holds, read without holding the thread the first time; null when there is none. From memory once read. */
export async function readKeptAsync(file: string): Promise<string | null> {
  const read = await texts.read(file)
  return read.ok ? read.value : null
}

/** Write a kept file now (another program reads it as soon as this answers). Throws when it could not be. */
export function writeKept(file: string, text: string): Promise<void> {
  return texts.setNow(file, text)
}

/** Keep `text` as what the file holds, now, and write it after a quiet: for a file only this module reads. */
export function keepLater(file: string, text: string): void {
  texts.set(file, text)
}

/** Every kept file written, and every write finished: for a test that reads one itself. */
export function flushKept(): Promise<void> {
  return texts.flush()
}

/** A kept folder removed: what it held is not known any more. */
export function forgetKept(dir: string): void {
  texts.forgetUnder(dir)
}
