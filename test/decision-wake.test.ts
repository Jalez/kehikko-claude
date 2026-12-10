import { describe, expect, test } from 'bun:test'
import { messageReadResult, type AgentMessage } from 'kehikot-module-protocol'
import { messageDelivery, type DeliverySession } from 'kehikot-module-protocol/serve'

import { answersQuestion, asleepState } from '../decisionWake.ts'

/**
 * Jalez/kehikko#694: a conversation whose background job waits at its prompt on the question it asked the person
 * (`needs-decision`; Claude Code calls the job `blocked`) is woken by a message to it — from a placed conversation or
 * from one outside Kehikot — once per question, through the protocol's own delivery loop. A question on screen, a
 * program that does not say where its process is, and a module's notice still never wake it.
 */

const ASKED = 1_765_000_000_000
const A = 'conv-asker'
type From = AgentMessage['from']
const nowhere = { epic: null, parts: [], kehikko: null }
const placed: From = { module: 'kehikot.codex', name: 'Codex', session: 'c-root', person: false, place: nowhere }
const outside: From = { module: 'kehikko.outside', name: 'Conversation outside Kehikot', session: 'addr-1', person: false, place: nowhere }
const notice: From = { module: 'kehikot.queue', name: 'Queue', session: null, person: false, place: nowhere }

let ids = 0
const message = (from: From, body = 'Yes, set Request changes.'): AgentMessage =>
  messageReadResult.parse({
    messages: [{ id: ++ids, at: new Date(ASKED + 60_000).toISOString(), from, to: { session: { module: 'kehikot.claude', session: A } }, thread: null, body }],
    unread: 0,
  }).messages[0]!

describe('where a conversation no run holds stands for a message', () => {
  test('blocked at its idle prompt on an open question it was not woken for: asleep, so it is resumed and typed into', () => {
    expect(asleepState({ state: 'needs-you', status: 'idle' }, ASKED, undefined)).toBe('asleep')
  })
  test('woken once for that question: it waits, as any conversation does, until its next turn', () => {
    expect(asleepState({ state: 'needs-you', status: 'idle' }, ASKED, ASKED)).toBe('asks')
    expect(asleepState({ state: 'needs-you', status: 'idle' }, ASKED + 1, ASKED)).toBe('asleep')
  })
  test('a question on screen, a program that does not say, or no open question: never typed into', () => {
    expect(asleepState({ state: 'needs-you', status: 'waiting' }, ASKED, undefined)).toBe('asks')
    expect(asleepState({ state: 'needs-you', status: null }, ASKED, undefined)).toBe('asks')
    expect(asleepState({ state: 'needs-you' }, ASKED, undefined)).toBe('asks')
    expect(asleepState({ state: 'needs-you', status: 'idle' }, null, undefined)).toBe('asks')
  })
  test('as before otherwise: working is busy, not running is asleep', () => {
    expect(asleepState({ state: 'working', status: 'busy' }, ASKED, undefined)).toBe('busy')
    expect(asleepState(undefined, ASKED, undefined)).toBe('asleep')
    expect(asleepState({ state: 'finished', status: 'idle' }, null, undefined)).toBe('asleep')
  })
})

describe('a conversation listed only for its question', () => {
  test('a placed or outside conversation’s word to it alone wakes it, once per question; the person’s always', () => {
    expect(answersQuestion(message(placed), true)).toBe(true)
    expect(answersQuestion(message(outside), true)).toBe(true)
    expect(answersQuestion(message(placed), false)).toBe(false)
    expect(answersQuestion(message({ ...placed, session: null, person: true }), false)).toBe(true)
  })
  test('never a module’s notice, nor a message to everyone or a place', () => {
    expect(answersQuestion(message(notice), true)).toBe(false)
    expect(answersQuestion({ ...message(placed), to: { project: true } }, true)).toBe(false)
    expect(answersQuestion({ ...message(placed), to: { place: { epic: 'methods' } } }, true)).toBe(false)
  })
})

describe('through the protocol’s delivery loop', () => {
  /** One asleep conversation at needs-decision, a host keeping `inbox` for it, and the module's resume that wakes it once per question. */
  function loop(from: From) {
    const inbox = [message(from)]
    let cursor = 0
    let clock = ASKED + 120_000
    const woken = new Map<string, number>()
    const resumed: string[] = []
    const you = { module: 'kehikot.claude', session: A, place: { epic: null, parts: [], kehikko: null } }
    const sessions = (): DeliverySession[] => [
      { key: A, token: 't'.repeat(32), own: true, state: asleepState({ state: 'needs-you', status: 'idle' }, ASKED, woken.get(A)), wake: true, act: true },
    ]
    const delivery = messageDelivery({
      module: 'kehikot.claude',
      queues: true,
      sessions,
      now: () => clock,
      read: async (_token: string, unread: boolean) => {
        const fresh = inbox.filter((one) => one.id > cursor)
        if (unread) {
          if (fresh.length) cursor = fresh.at(-1)!.id
          return { ok: true as const, data: messageReadResult.parse({ messages: fresh, unread: 0, you }) }
        }
        return { ok: true as const, data: messageReadResult.parse({ messages: inbox, unread: fresh.length, you }) }
      },
      type: () => false,
      resume: async (key: string, text: string) => {
        woken.set(key, ASKED)
        resumed.push(text)
        return true
      },
    })
    return {
      delivery,
      resumed,
      more: (body: string) => inbox.push(message(from, body)),
      later: (ms: number) => (clock += ms),
    }
  }

  for (const [who, from] of [['a placed conversation', placed], ['a conversation outside Kehikot', outside]] as const) {
    test(`a reply from ${who} wakes it with the reply, and a second message waits for its next turn`, async () => {
      const l = loop(from)
      await l.delivery.tick()
      expect(l.resumed).toHaveLength(1)
      expect(l.resumed[0]).toContain('Yes, set Request changes.')
      /* Its reply came back and the sender answered again: no second wake for the same question, however long it waits. */
      l.more('And merge it after.')
      l.later(60 * 60_000)
      await l.delivery.tick()
      await l.delivery.look()
      expect(l.resumed).toHaveLength(1)
    })
  }
})
