import { expect, test } from 'bun:test'
import { ClaudeWorld } from '../behaviour/world.ts'
import { answer, type Listing } from '../doors.ts'
import { Runs, headless, TICKET } from '../live.ts'
import { placeKey } from '../place.ts'
import { PROGRAM, recordFile } from '../program.ts'
import { born, flushRecord, readPlaces } from '../record.ts'
import { change } from '../recordStorage.ts'
import { decide, keepConversation } from '../src/view/places.ts'
import type { Api } from '../src/api.ts'

test('Root restores its personal owner alongside a historic task and refuses stale replacements', async () => {
  const world = new ClaudeWorld()
  try {
    const projectPath = world.project
    const root = { epic: null, parts: [], kehikko: { key: 'k1a2b3c4' } }
    const key = placeKey(root)
    const a = world.conversation('Historic run')
    const b = world.conversation('Root parent')
    expect(born(projectPath, root, b, null).ok).toBe(true)
    expect(change(projectPath, places => {
      places.sessions[a] = { added: new Date().toISOString(), lastActive: null, home: key, label: 'Historic run', task: true }
      Object.assign(places.places[key]!, { sessions: [a, b], own: b, current: b })
    }, true).ok).toBe(true)
    const api: Pick<Api, 'assign'> = {
      async assign(projectPath, key, session, own, _name, replace) {
        const result = await answer('POST', '/api/assign', new URLSearchParams(), { projectPath, key, session, own, replace }, TICKET)
        if (!(result?.body as { ok?: boolean })?.ok) throw new Error('Review again')
      },
    }
    const readListing = async () => {
      const result = await answer('GET', '/api/place', new URLSearchParams({ projectPath, key }), null, TICKET)
      return result?.body as Listing
    }
    const automatic = await readListing()
    expect(automatic.attached).toEqual([b])
    expect(decide(automatic, a)).toEqual({ do: 'open', session: b })
    const keep = (ids: readonly string[], id: string) => keepConversation(api, { projectPath, key }, ids, id)
    // An explicitly kept task makes this a real conflict.
    expect(change(projectPath, places => { places.sessions[a]!.kept = true }, true).ok).toBe(true)
    await expect(keep([b], b)).rejects.toThrow('Review again')
    const listing = await readListing()
    const attached = listing.attached
    expect(new Set(attached)).toEqual(new Set([a, b]))
    expect(listing.current).toBe(b)
    expect(listing.own).toBe(b)
    expect(decide(listing, b).do).toBe('unavailable')
    // New and a blind Resume of its closed, sessionless view issue the same request.
    let starts = 0
    const runs = new Runs({ program: { ...PROGRAM, active: async () => ({ known: true, active: [] }) },
      port: () => 9, doors: async () => [], place: async () => null, screen: headless, every: null, watchEvery: null, meterEvery: null,
      spawn: () => { starts++
        return { pid: 0, write() {}, resize() {}, kill() {}, onData() {}, onExit() {} } } })
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await runs.open({
        what: 'session', projectPath, place: { ...root, kehikkoName: 'Root' }, session: null, cols: 80, rows: 24,
      }, { say() {}, output() {}, close() {} })
      expect(result).toMatchObject({ code: 4403, why: expect.stringContaining('more than one is attached') })
    }
    expect((await readListing()).attached).toEqual(attached)
    expect(starts).toBe(0)
    await keep(attached!, b)
    await expect(keep(attached!, b)).rejects.toThrow('Review again')
    const saved = readPlaces(projectPath)
    if (!saved.ok) throw new Error(saved.error)
    expect(saved.value.places[key]).toMatchObject({ own: b, sessions: [b] })
    expect(saved.value.sessions[a]?.detached).toBeTruthy()
    expect(await recordFile(projectPath, a)).toBeTruthy()
    expect(decide(await readListing(), a)).toEqual({ do: 'open', session: b })
    const resumed = await runs.open({
      what: 'session', projectPath, place: { ...root, kehikkoName: 'Root' }, session: b, cols: 80, rows: 24,
    }, { say() {}, output() {}, close() {} })
    if ('code' in resumed) throw new Error(resumed.why)
    expect(starts).toBe(1)
    expect(runs.find(b)).toBeTruthy()
  } finally { flushRecord(); await world.end() }
})
