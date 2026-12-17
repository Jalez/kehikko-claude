import { describe, expect, test } from 'bun:test'

import { during, plain, startStallLog, stir } from '../stall.ts'

/*
 * The stall log (stall.ts): a held thread is said, with what was under way, and nothing of anybody's.
 */

describe('the stall log', () => {
  test('a forced block is said, naming what was under way', async () => {
    const lines: string[] = []
    const log = startStallLog((line) => lines.push(line), { heldMs: 200, everyMs: 50 })
    try {
      /* Let the clock start ticking, then hold the thread. */
      await new Promise((r) => setTimeout(r, 60))
      during('GET /api/sessions', () => {
        const end = performance.now() + 350
        while (performance.now() < end) {
          /* Held on purpose. */
        }
      })
      await new Promise((r) => setTimeout(r, 120))
    } finally {
      log.stop()
    }
    expect(lines.length).toBeGreaterThanOrEqual(1)
    const [line] = lines
    expect(line).toMatch(/^claude: the event loop was held for about \d+ ms/)
    expect(Number(/about (\d+) ms/.exec(line!)![1])).toBeGreaterThanOrEqual(200)
    expect(line).toContain('under way: GET /api/sessions (')
    expect(line).toContain('last begun: GET /api/sessions')
  })

  test('a thread that is not held says nothing', async () => {
    const lines: string[] = []
    const log = startStallLog((line) => lines.push(line), { heldMs: 200, everyMs: 20 })
    await new Promise((r) => setTimeout(r, 120))
    log.stop()
    expect(lines).toEqual([])
  })

  test('async work is under way until it settles', async () => {
    const lines: string[] = []
    const log = startStallLog((line) => lines.push(line), { heldMs: 100, everyMs: 20 })
    try {
      await new Promise((r) => setTimeout(r, 30))
      await during('socket: open a session', async () => {
        await new Promise((r) => setTimeout(r, 10))
        const end = performance.now() + 200
        while (performance.now() < end) {
          /* Held on purpose, after an await. */
        }
      })
      await new Promise((r) => setTimeout(r, 60))
    } finally {
      log.stop()
    }
    expect(lines.join('\n')).toContain('socket: open a session (')
  })

  test('the clock sleeps while nothing happens, and wakes for work and for a terminal that prints', async () => {
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
    const hold = (ms: number) => {
      const end = performance.now() + ms
      while (performance.now() < end) {
        /* Held on purpose. */
      }
    }
    const lines: string[] = []
    const log = startStallLog((line) => lines.push(line), { heldMs: 100, everyMs: 20, tailMs: 60, waitMostMs: 200 })
    try {
      expect(log.ticking()).toBe(true)
      await wait(150)
      expect(log.ticking()).toBe(false)
      /* Asleep, then a request that holds the thread at once: said all the same. */
      during('GET /api/sessions', () => hold(200))
      await wait(40)
      expect(lines.length).toBe(1)
      expect(lines[0]).toContain('GET /api/sessions (')
      await wait(150)
      expect(log.ticking()).toBe(false)
      /* A terminal prints, and what that sets off holds the thread. */
      stir()
      setTimeout(() => hold(200), 10)
      await wait(260)
      expect(lines.length).toBe(2)
      /* One thing under way for long keeps the clock for its first while only. */
      const long = during('socket: install', () => wait(500))
      await wait(120)
      expect(log.ticking()).toBe(true)
      await wait(230)
      expect(log.ticking()).toBe(false)
      await long
      expect(log.ticking()).toBe(true)
    } finally {
      log.stop()
    }
  })

  test('a label carries no id, token or long number', () => {
    expect(plain('GET /api/session/0c49d892-3069-4ff3-8c03-1ca5a0000000/end?token=abcdefghijklmnopqrstuvwxyz0123')).toBe('GET /api/session/:id/end?token=:token')
    expect(plain('POST /api/kehikko/123456')).toBe('POST /api/kehikko/:n')
    expect(plain('x'.repeat(200)).length).toBeLessThanOrEqual(80)
  })
})
