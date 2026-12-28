import { change } from '../recordStorage.ts'
import { keepDecision, pendingDecisions } from 'kehikot-agent-kit/run/decisions'
import { expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { ClaudeWorld } from '../behaviour/world.ts'
import { born, markSession, readPlaces } from '../record.ts'
import { placeKey } from '../place.ts'
import { deleteConversation } from '../sessionDeletion.ts'
import { recordRows } from '../live.ts'

for (const state of ['working', 'needs-you'] as const) {
  test('an absent conversation with saved ' + state + ' is deletable, but a new question requires review', async () => {
    const world = new ClaudeWorld()
    try {
      const project = world.project
      const place = { epic: 'auth', parts: [], kehikko: { key: 'k1a2b3c4' }, kehikkoName: 'Development' }
      const id = randomUUID()
      born(project, place, randomUUID(), null, { label: 'Own' })
      // A second attachment can only come from an older release.
      change(project, places => {
        const key = placeKey(place)
        places.places[key]!.sessions.push(id)
        places.sessions[id] = { added: new Date().toISOString(), lastActive: null, label: 'Extra', home: key }
      })
      const ask = (confirm = false, reviewed?: string) => deleteConversation(project, placeKey(place), id, confirm, reviewed)
      markSession(project, id, entry => {
        entry.stated = { state, since: 1 }
        if (state === 'working') entry.working = new Date(1).toISOString()
        return true
      })
      const before = readPlaces(project)
      if (!before.ok) throw Error(before.error)
      const list = recordRows(before.value, project, Date.now()).find(row => row.id.startsWith('others-here:'))
      expect(list?.detail).toContain('idle')
      expect((await ask()).outcome).toBe('ask')
      const question = (at: number) => markSession(project, id, entry => {
        return keepDecision(entry, { id: randomUUID(), at, text: 'Keep this?', choices: [] })
      })
      question(1)
      expect((await ask(true)).outcome).toBe('refused')
      const first = await ask()
      if (!('reviewed' in first)) throw Error(JSON.stringify(first))
      expect(first.lost).toContain('Keep this?')
      question(2)
      expect((await ask(true, first.reviewed)).outcome).toBe('refused')
      const second = await ask()
      if (!('reviewed' in second)) throw Error(JSON.stringify(second))
      expect((await ask(true, second.reviewed)).outcome).toBe('deleted')
      const read = readPlaces(project)
      if (!read.ok) throw Error(read.error)
      const entry = read.value.sessions[id]!
      expect(pendingDecisions(entry)).toEqual([])
      expect(entry.decisions?.map(one => one.closed?.kind)).toEqual(['cancelled', 'cancelled'])
      expect(entry.decisions?.map(one => one.id)).toEqual(JSON.parse(second.reviewed).map((one: { id: string }) => one.id))
    } finally { await world.end() }
  })
}
