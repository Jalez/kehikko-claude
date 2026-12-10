import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { messageDelivery, type DeliverySession } from 'kehikot-module-protocol/serve'
import { messageReadResult } from 'kehikot-module-protocol'

import { LISTED_FOR_MS, deliveriesOf } from '../live.ts'

/**
 * A knock from the host names the project whose messages changed (#548). Only that project's sessions
 * are asked about; before, every session in every project was, and nearly every answer was the one before.
 */

const you = { module: 'kehikot.claude', session: 's', place: { epic: null, parts: [], kehikko: null } }
const session = (key: string): DeliverySession => ({ key, token: `t-${key}`, own: true, state: 'busy', wake: true, act: false })

function scene() {
  /* Four sessions in one project, three in another: what Monitor saw live. */
  const where = new Map<string, string>([
    ['a1', '/p/alpha'],
    ['a2', '/p/alpha'],
    ['a3', '/p/alpha'],
    ['a4', '/p/alpha'],
    ['b1', '/p/beta'],
    ['b2', '/p/beta'],
    ['b3', '/p/beta'],
  ])
  const reads: string[] = []
  const read = async (token: string) => {
    reads.push(token)
    return { ok: true as const, data: messageReadResult.parse({ messages: [], unread: 0, you }) }
  }
  const make = (sessions: () => DeliverySession[]) =>
    messageDelivery({ module: 'kehikot.claude', queues: true, sessions, read: read as never, type: () => true, now: () => 1_000_000 })
  const clock = { at: 0 }
  const deliveries = deliveriesOf(() => [...where.keys()].map(session), (key) => where.get(key), make, { now: () => clock.at })
  return { deliveries, reads, where, clock }
}

describe('a knock looks at the project it names', () => {
  test('thirty knocks for one project ask about its four sessions, never the other project’s three', async () => {
    const { deliveries, reads } = scene()
    /* The first look of each session asks once, as before. */
    await deliveries.tick()
    expect(reads).toHaveLength(7)
    reads.length = 0
    /* A minute of knocks for one project, one every 2 s. */
    for (let n = 0; n < 30; n += 1) await deliveries.tick('/p/alpha')
    /* Before: 30 knocks × 7 sessions = 210 reads. Now: 30 × 4 = 120, and none for beta. */
    expect(reads).toHaveLength(120)
    expect(reads.some((one) => one.startsWith('t-b'))).toBe(false)
  })

  test('a project with no session here is not looked at; a project that appears gets its loop', async () => {
    const { deliveries, reads, where, clock } = scene()
    expect(await deliveries.tick('/p/gamma')).toBe(0)
    expect(reads).toHaveLength(0)
    where.set('g1', '/p/gamma')
    clock.at += LISTED_FOR_MS
    await deliveries.tick('/p/gamma')
    expect(reads).toEqual(['t-g1'])
    expect(deliveries.projects().sort()).toEqual(['/p/alpha', '/p/beta', '/p/gamma'])
  })

  test('a knock that names its sessions asks about those alone (protocol 2.162.0)', async () => {
    const { deliveries, reads } = scene()
    await deliveries.tick()
    reads.length = 0
    /* Thirty messages to one session: before, 30 × 4 asks, each a check of this server's pass by the host. */
    for (let n = 0; n < 30; n += 1) await deliveries.tick('/p/alpha', ['a2'])
    expect(reads).toEqual(Array.from({ length: 30 }, () => 't-a2'))
    await deliveries.tick('/p/alpha', [])
    expect(reads).toHaveLength(30)
  })

  test('the deliver route hands the knock’s sessions to the delivery', () => {
    expect(readFileSync(join(import.meta.dir, '..', 'doors.ts'), 'utf8')).toContain('delivery?.tick(project, knock.sessions)')
  })

  test('a knock without a project (an older host) looks at every project, as before', async () => {
    const { deliveries, reads } = scene()
    await deliveries.tick()
    reads.length = 0
    await deliveries.tick()
    expect(reads).toHaveLength(7)
  })
})

describe('the timer', () => {
  test('one look at every project lists the sessions once', async () => {
    let listings = 0
    const where = new Map([['a1', '/p/alpha'], ['b1', '/p/beta'], ['c1', '/p/gamma']])
    const looked: string[] = []
    const deliveries = deliveriesOf(
      () => (listings += 1, [...where.keys()].map(session)),
      (key) => where.get(key),
      (sessions) => ({ tick: async () => 0, look: async () => (looked.push(...sessions().map((one) => one.key)), 0) }),
      { now: () => 0 },
    )
    await deliveries.look()
    expect(looked.sort()).toEqual(['a1', 'b1', 'c1'])
    expect(listings).toBe(1)
  })
})
