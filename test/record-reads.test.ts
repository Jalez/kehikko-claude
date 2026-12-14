import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { listing } from '../doors.ts'
import { Runs, headless } from '../live.ts'
import { placeKey } from '../place.ts'
import { recordDirs } from '../program.ts'
import { attach, flushRecord, readPlaces, recordParses } from '../record.ts'

/*
 * A project with hundreds of spaces holds hundreds of conversations, and a listing asks the record about each of
 * them (`recordedFolder`, through the kit's `inFolders`). Reading and parsing the whole file for every one of those
 * held this process's one thread for most of a second per listing at 400 conversations, and every terminal's
 * keystrokes waited behind it: the lag grew with the project, not with what was on screen. The record is read once
 * per event and parsed once per version of the file.
 */
const project = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-claude-reads-')))
afterAll(() => rmSync(project, { recursive: true, force: true }))

const SPACES = 120
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const placeOf = (n: number) => ({ epic: 'big', parts: [`c${n}`], kehikko: { key: 'main' }, kehikkoName: 'Main', space: [{ id: 'big', name: 'Big' }, { id: `c${n}`, name: `Child ${n}` }] })

const [dir] = recordDirs(project)
mkdirSync(dir!, { recursive: true })
for (let n = 1; n <= SPACES; n++) {
  writeFileSync(join(dir!, `${id(n)}.jsonl`), `${JSON.stringify({ type: 'user', message: { content: `work ${n}` } })}\n`)
  attach(project, placeOf(n), id(n), { label: `work ${n}` })
}
await flushRecord()

describe('the record, in a project with many spaces', () => {
  test('is the same value for every read of one event, and nothing may change it', () => {
    const one = readPlaces(project)
    const two = readPlaces(project)
    if (!one.ok || !two.ok) throw new Error('unread')
    expect(two.value).toBe(one.value)
    expect(Object.isFrozen(one.value.sessions)).toBe(true)
    expect(Object.keys(one.value.sessions)).toHaveLength(SPACES)
  })

  test('a listing parses it at most once, whatever the number of conversations, and an unchanged file not again', async () => {
    const runs = new Runs({ spawn: () => { throw new Error('nothing is started by reading') }, screen: headless })
    const key = placeKey(placeOf(1))
    await listing(project, key, runs)
    const before = recordParses.count
    await listing(project, key, runs)
    await listing(project, placeKey(placeOf(SPACES)), runs)
    expect(recordParses.count - before).toBe(0)
  })

  test('a change is read back at once, in the same event', () => {
    const extra = id(SPACES + 1)
    const before = readPlaces(project)
    attach(project, placeOf(1), extra)
    const after = readPlaces(project)
    if (!before.ok || !after.ok) throw new Error('unread')
    expect(Object.hasOwn(before.value.sessions, extra)).toBe(false)
    expect(Object.hasOwn(after.value.sessions, extra)).toBe(true)
  })
})
