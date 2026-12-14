import { afterAll, describe, expect, spyOn, test } from 'bun:test'
import * as fsPromises from 'node:fs/promises'
import { mkdtempSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'

import { STAMP_FILE, sessionPlugin } from '../skills.ts'

/*
 * A background conversation's plugin folder is rewritten at every start and wake of it. When nothing in it would
 * change, nothing is written: its stamp (a hash of everything it would hold) says so, and that is all that is read.
 */

const TOKEN = 'T0kenT0kenT0kenT0kenT0kenT0kenT0ken_-x'
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-claude-stamp-')))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/** Every file under `dir`, with when it was last written. */
function written(dir: string): Record<string, number> {
  const out: Record<string, number> = {}
  const walk = (at: string) => {
    for (const one of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, one.name)
      if (one.isDirectory()) walk(path)
      else out[relative(dir, path)] = statSync(path).mtimeMs
    }
  }
  walk(dir)
  return out
}

describe('the plugin folder', () => {
  test('is not written again when nothing in it would change, and is when something would', async () => {
    const base = mkdtempSync(join(scratch, 'base-'))
    const into = join(scratch, 'kept-plugin')
    const options = { base, claudeDir: base, token: TOKEN, registration: join(scratch, 'none.json'), into }
    expect(await sessionPlugin([], options)).toBe(into)
    const before = written(into)
    expect(Object.keys(before)).toContain(STAMP_FILE)

    await new Promise((r) => setTimeout(r, 20))
    const writes = spyOn(fsPromises, 'writeFile')
    const renames = spyOn(fsPromises, 'rename')
    try {
      expect(await sessionPlugin([], options)).toBe(into)
      expect(writes).not.toHaveBeenCalled()
      expect(renames).not.toHaveBeenCalled()
    } finally {
      writes.mockRestore()
      renames.mockRestore()
    }
    /* Only its times are made new (`keepFresh`, #174): the same files, none written. */
    expect(Object.keys(written(into)).sort()).toEqual(Object.keys(before).sort())

    /* Something that would change: the words the guard hook says when Kehikot does not answer. */
    expect(await sessionPlugin([], { ...options, unguarded: 'Kehikot is not answering.' })).toBe(into)
    const after = written(into)
    expect(after[STAMP_FILE]).not.toBe(before[STAMP_FILE])
  })
})
