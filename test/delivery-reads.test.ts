import { describe, expect, test } from 'bun:test'
import { messageDelivery, type DeliverySession } from 'kehikot-module-protocol/serve'
import { messageReadResult } from 'kehikot-module-protocol'

import { ASLEEP_REUSE_MS, RETRY_FIRST_MS, RETRY_MOST_MS, quietReads } from '../deliveryReads.ts'

/**
 * #548: Monitor saw 231 `messages.read` in 2 minutes from this module, 226 answered as the one before, each with
 * the host's pass check behind it. A refusal was asked again at every look, and an asleep session at every knock.
 */

const you = { module: 'kehikot.claude', session: 's', place: { epic: null, parts: [], kehikko: null } }
const nothing = { ok: true as const, data: messageReadResult.parse({ messages: [], unread: 0, you }) }
const refused = { ok: false as const, why: 'This host does not hold that token.', refused: 'project' as const }

function clock() {
  const at = { now: 1_000_000 }
  return { at, now: () => at.now }
}

describe('a refusal is not asked again at every look', () => {
  test('two minutes of looks every 5 s ask a refused token 3 times, not 24', async () => {
    const time = clock()
    let reads = 0
    const quiet = quietReads(
      async () => {
        reads += 1
        return refused as never
      },
      () => 'idle',
      time.now,
    )
    const session: DeliverySession = { key: 'a', token: 't-a', own: true, state: 'idle', wake: true, act: false }
    const delivery = messageDelivery({ module: 'kehikot.claude', queues: true, sessions: () => [session], read: quiet.read, type: () => true, now: time.now })
    for (let n = 0; n < 24; n += 1) {
      await delivery.look()
      time.at.now += 5_000
    }
    /* Before: 24 (the loop marks a failed session to be asked at its next look). Now: at 0 s, 10 s and 30 s, then 70 s. */
    expect(reads).toBeLessThanOrEqual(4)
    expect(reads).toBeGreaterThanOrEqual(3)
  })

  test('the wait doubles up to the safety interval, an answer ends it, and a knock asks at once', async () => {
    const time = clock()
    let answer: unknown = refused
    let reads = 0
    const quiet = quietReads(
      async () => {
        reads += 1
        return answer as never
      },
      () => 'idle',
      time.now,
    )
    expect((await quiet.read('t', false)).ok).toBe(false)
    expect(reads).toBe(1)
    time.at.now += RETRY_FIRST_MS - 1
    await quiet.read('t', false)
    expect(reads).toBe(1)
    time.at.now += 1
    await quiet.read('t', false)
    expect(reads).toBe(2)
    for (let n = 0; n < 12; n += 1) {
      time.at.now += RETRY_MOST_MS
      await quiet.read('t', false)
    }
    time.at.now += RETRY_MOST_MS - 1
    const before = reads
    await quiet.read('t', false)
    expect(reads).toBe(before)
    quiet.knocked()
    answer = nothing
    expect((await quiet.read('t', false)).ok).toBe(true)
    expect(reads).toBe(before + 1)
    /* Answered: asked as the loop says again. */
    await quiet.read('t', false)
    expect(reads).toBe(before + 2)
  })

  test('a throw is a failure like a refusal, never thrown at the loop', async () => {
    const time = clock()
    const quiet = quietReads(
      async () => {
        throw new Error('no host')
      },
      () => 'idle',
      time.now,
    )
    expect(await quiet.read('t', false)).toMatchObject({ ok: false, why: 'no host' })
  })
})

describe('an asleep session is not asked at every knock', () => {
  test('thirty knocks in a minute ask an asleep session twice, an idle one every time', async () => {
    const time = clock()
    const reads: string[] = []
    const sessions: DeliverySession[] = [
      { key: 'idle', token: 't-idle', own: true, state: 'idle', wake: true, act: false },
      { key: 'asleep', token: 't-asleep', own: true, state: 'asleep', wake: true, act: false },
    ]
    const quiet = quietReads(
      async (token) => {
        reads.push(token)
        return nothing as never
      },
      (token) => sessions.find((one) => one.token === token)?.state,
      time.now,
    )
    const delivery = messageDelivery({ module: 'kehikot.claude', queues: true, sessions: () => sessions, read: quiet.read, type: () => true, resume: () => true, now: time.now })
    for (let n = 0; n < 30; n += 1) {
      quiet.knocked()
      await delivery.tick()
      time.at.now += 2_000
    }
    expect(reads.filter((one) => one === 't-idle')).toHaveLength(30)
    expect(reads.filter((one) => one === 't-asleep').length).toBeLessThanOrEqual(Math.ceil(60_000 / ASLEEP_REUSE_MS))
  })

  test('the take, which moves the host’s cursor, is always asked', async () => {
    const time = clock()
    let reads = 0
    const quiet = quietReads(
      async () => {
        reads += 1
        return nothing as never
      },
      () => 'asleep',
      time.now,
    )
    await quiet.read('t', false)
    await quiet.read('t', false)
    expect(reads).toBe(1)
    await quiet.read('t', true)
    await quiet.read('t', true)
    expect(reads).toBe(3)
  })
})
