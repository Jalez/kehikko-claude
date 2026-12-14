import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { configDirOf, sweepKept } from '../doorConfig.ts'
import * as skills from '../skills.ts'

const { sessionPlugin } = skills
/* Read off the module, not imported by name: a release without it fails the test that needs it, not the file. */
const keepFresh = (dir: string): Promise<void> => (skills as { keepFresh?: (dir: string) => Promise<void> }).keepFresh?.(dir) ?? Promise.resolve()

/*
 * Jalez/kehikko-claude#174. A session's folders are in this user's temporary folder, and macOS cleans that folder
 * every night at 03:35 (`com.apple.bsd.dirhelper`): every file nobody wrote for three days goes, whatever runs it.
 * A plugin folder is written once and then only read (an unchanged one is not written at all), so a session that
 * ran for three days lost its hook scripts: every hook exited 127 and its guard did not run. And the folders it
 * emptied stayed: the sweep took a folder for used as long as something was taken out of it.
 */

const TOKEN = 'T0kenT0kenT0kenT0kenT0kenT0kenT0ken_-x'
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-claude-sweep-')))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const DAY = 24 * 60 * 60_000

/** Set every file and folder under `dir` (and it) to `when`, as if nothing had written them since. */
function age(dir: string, when: number): void {
  const walk = (at: string) => {
    for (const one of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, one.name)
      if (one.isDirectory()) walk(path)
      utimesSync(path, when / 1000, when / 1000)
    }
  }
  walk(dir)
  utimesSync(dir, when / 1000, when / 1000)
}

describe('a session plugin folder the system cleaned', () => {
  test('is written whole again at the next start, though its stamp still says it is whole', async () => {
    const base = mkdtempSync(join(scratch, 'base-'))
    const into = join(scratch, 'kept', 'plugin')
    const options = { base, claudeDir: base, token: TOKEN, registration: join(scratch, 'none.json'), into }
    expect(await sessionPlugin([], options)).toBe(into)
    /* What the night's clean took in the issue: the scripts and the hooks; the stamp beside the token stayed. */
    for (const gone of ['context.sh', 'guard.sh', 'statusline.sh', join('hooks', 'hooks.json')]) rmSync(join(into, gone))
    expect(await sessionPlugin([], options)).toBe(into)
    for (const back of ['context.sh', 'guard.sh', 'statusline.sh', join('hooks', 'hooks.json')]) expect(existsSync(join(into, back))).toBe(true)
  })

  test('is not left to look three days old: a start and a hook make every file in it new', async () => {
    const base = mkdtempSync(join(scratch, 'base-'))
    const into = join(scratch, 'fresh', 'plugin')
    const options = { base, claudeDir: base, token: TOKEN, registration: join(scratch, 'none.json'), into }
    await sessionPlugin([], options)
    const old = Date.now() - 4 * DAY
    age(join(scratch, 'fresh'), old)
    /* Unchanged, so nothing is written: and still nothing in it is left looking old. */
    await sessionPlugin([], options)
    expect(Date.now() - statSync(join(into, 'guard.sh')).mtimeMs).toBeLessThan(DAY)
    expect(Date.now() - statSync(join(into, 'guard.sh')).atimeMs).toBeLessThan(DAY)

    age(join(scratch, 'fresh'), old)
    await keepFresh(join(scratch, 'fresh'))
    for (const one of ['context.sh', 'guard.sh', join('hooks', 'hooks.json'), join('kehikot', 'token')]) expect(Date.now() - statSync(join(into, one)).mtimeMs).toBeLessThan(DAY)
    expect(Date.now() - statSync(join(scratch, 'fresh')).mtimeMs).toBeLessThan(DAY)
  })
})

describe('the sweep of kept folders', () => {
  test('removes the folders that hold no file any more, and leaves one being made and one in use', () => {
    const base = mkdtempSync(join(scratch, 'sweep-'))
    const root = configDirOf(base)
    const now = Date.now()
    const folder = (name: string, files: boolean, when: number) => {
      const dir = join(root, name)
      mkdirSync(join(dir, 'plugin', 'kehikot'), { recursive: true })
      mkdirSync(join(dir, 'plugin', 'hooks'), { recursive: true })
      if (files) {
        writeFileSync(join(dir, 'mcp.json'), '{}')
        writeFileSync(join(dir, 'plugin', 'kehikot', 'token'), TOKEN)
      }
      age(dir, when)
      return dir
    }
    /* Emptied by the system's clean days ago: a session that can be woken has its doors file at least. */
    const emptied = folder('session-aaaaaaaaaaaaaaaaaaaaaaaa', false, now - 2 * DAY)
    /* Just made, its files not written yet. */
    const making = folder('session-bbbbbbbbbbbbbbbbbbbbbbbb', false, now - 60_000)
    /* In use: written to two days ago. */
    const used = folder('session-cccccccccccccccccccccccc', true, now - 2 * DAY)
    /* Nothing written for longer than a kept folder is kept. */
    const finished = folder('session-dddddddddddddddddddddddd', true, now - 15 * DAY)

    expect(sweepKept(base, undefined, now)).toBe(2)
    expect(existsSync(emptied)).toBe(false)
    expect(existsSync(finished)).toBe(false)
    expect(existsSync(making)).toBe(true)
    expect(existsSync(used)).toBe(true)
    expect(existsSync(join(used, 'plugin', 'kehikot', 'token'))).toBe(true)
  })
})
