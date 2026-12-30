import { expect, test } from 'bun:test'
import { deletionFor, detachmentFor } from 'kehikot-agent-kit/page/others-here'
import { ClaudeWorld } from '../behaviour/world.ts'
import { answer, TICKET } from '../doors.ts'
import { placeKey } from '../place.ts'
import { born, flushRecord, readPlaces } from '../record.ts'
import { change } from '../recordStorage.ts'
import { api } from '../src/api.ts'
import { keepConversation } from '../src/view/places.ts'
import { resumeChoice } from '../src/view/attachment-recovery.tsx'

test('same labels: detach, keep, resume and review deletion by id through Claude client and routes', async () => {
  const world = new ClaudeWorld()
  const original = globalThis.fetch
  try {
    const projectPath = world.project
    const root = { epic: null, parts: [], kehikko: { key: 'k1a2b3c4' } }
    const key = placeKey(root)
    const at = { projectPath, key }
    const task = world.conversation('Same')
    const owner = world.conversation('Same')
    const other = world.conversation('Same')
    expect(born(projectPath, root, owner, null).ok).toBe(true)
    const add = (id: string, task: boolean) => change(projectPath, places => {
      places.sessions[id] = { added: new Date().toISOString(), lastActive: null, home: key, label: 'Same', ...(task ? { task: true } : {}) }
      places.places[key]!.sessions.unshift(id)
    }, true)
    expect(add(other, false).ok).toBe(true)
    expect(add(task, true).ok).toBe(true)
    globalThis.fetch = Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://synthetic.invalid')
      const result = await answer(init?.method ?? 'GET', url.pathname, url.searchParams,
        init?.body ? JSON.parse(String(init.body)) : null, TICKET)
      return Response.json(result?.body, { status: result?.status ?? 404 })
    }, { preconnect: original.preconnect }) as typeof fetch
    const read = () => api.place(projectPath, key)
    const before = await read()
    expect(new Set(before.attached)).toEqual(new Set([task, owner, other]))
    const refreshed: string[] = []
    const detach = detachmentFor(at, api.detach, id => refreshed.push(id))
    await detach(task)
    expect(refreshed).toEqual([task])
    const after = await read()
    expect(new Set(after.attached)).toEqual(new Set([owner, other]))
    await expect(keepConversation(api, at, before.attached, owner)).rejects.toThrow()
    await keepConversation(api, at, after.attached, owner)
    expect(resumeChoice(await read()).id).toBe(owner)
    const extra = world.conversation('Same')
    expect(add(extra, true).ok).toBe(true)
    const remove = deletionFor(at, api.deleteOther, () => refreshed.push('delete'))
    const review = await remove(extra, false)
    if (review.outcome !== 'ask') throw new Error(JSON.stringify(review))
    expect((await read()).sessions.some(row => row.id === extra)).toBe(true)
    expect((await remove(extra, true, review.reviewed)).outcome).toBe('deleted')
    expect(refreshed).toEqual([task, 'delete'])
    flushRecord()
    const saved = readPlaces(projectPath)
    if (!saved.ok) throw new Error(saved.error)
    expect(saved.value.places[key]?.sessions).toEqual([owner])
    for (const id of [task, other, extra]) expect(saved.value.sessions[id]?.detached).toBeTruthy()
    expect((await read()).attached).toEqual([owner])
  } finally {
    globalThis.fetch = original
    flushRecord()
    await world.end()
  }
})
