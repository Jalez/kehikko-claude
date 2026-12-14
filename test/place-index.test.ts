import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ordered } from '../doors.ts'
import { placeEntryFor } from '../live.ts'
import { placeKey } from '../place.ts'
import { attach, flushRecord, homeOf, readPlaces, type Places } from '../record.ts'

/*
 * A listing orders every conversation of the project by the places that list it (`ordered`), and a delivery look
 * finds each one's place (`placeEntryFor`). Scanning every place for every conversation grew with the square of the
 * project: in one with hundreds of spaces, hundreds × hundreds on the one thread. The record's places are now
 * enumerated once per version of it, whatever the number of conversations.
 */
const project = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-claude-index-')))
afterAll(() => rmSync(project, { recursive: true, force: true }))

const N = 150
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const placeOf = (n: number) => ({ epic: 'big', parts: [`c${n}`], kehikko: { key: 'main' }, kehikkoName: 'Main', space: [{ id: 'big', name: 'Big' }, { id: `c${n}`, name: `Child ${n}` }] })
for (let n = 1; n <= N; n++) attach(project, placeOf(n), id(n), { label: `work ${n}` })
/* One conversation listed in two places of the same space: it is "near" the place it is not shown at. */
attach(project, placeOf(2), id(1))
await flushRecord()

/** The record as read, with every enumeration of its places counted. */
function counted(): { places: Places; enumerations: () => number } {
  const read = readPlaces(project)
  if (!read.ok) throw new Error(read.error)
  let n = 0
  const places = new Proxy(read.value.places, {
    ownKeys(target) {
      n += 1
      return Reflect.ownKeys(target)
    },
  })
  return { places: Object.freeze({ ...read.value, places }), enumerations: () => n }
}

describe('the places of a record with many conversations', () => {
  test('are enumerated once per version of the record, not once per conversation', () => {
    const { places, enumerations } = counted()
    const held = Array.from({ length: N }, (_, n) => ({ id: id(n + 1) }) as Parameters<typeof ordered>[0][number])
    const key = placeKey(placeOf(3))
    const near = ordered(held, [id(3)], key, places)
    for (let n = 1; n <= N; n++) placeEntryFor(places, id(n))
    for (let n = 1; n <= N; n++) homeOf(places, id(n))
    expect(enumerations()).toBeLessThanOrEqual(1)
    /* What they say is as before: the one listed in another place of the space first, with that place in words. */
    expect(near[0]!.one.id).toBe(id(1))
    expect(near[0]!.near).toHaveLength(2)
    expect(placeEntryFor(places, id(5))).toBe(places.places[placeKey(placeOf(5))]!)
  })

  test('a copy of a caller’s own, which may change, is read as it is now', () => {
    const read = readPlaces(project)
    if (!read.ok) throw new Error(read.error)
    const mine = structuredClone(read.value)
    const key = placeKey(placeOf(7))
    expect(homeOf(mine, id(7))).toBe(key)
    mine.places[key]!.sessions = []
    mine.sessions[id(7)]!.home = undefined
    expect(homeOf(mine, id(7))).toBeNull()
  })
})
