import { describe, expect, test } from 'bun:test'

import type { Listing } from '../doors.ts'
import { Runs, headless } from '../live.ts'
import { PROGRAM, type Running } from '../program.ts'
import { sameListing } from 'kehikot-agent-kit/page/sessions-core'

/*
 * What is running is asked of the program itself (`claude agents --json`, a process). A listing, the watch, an
 * open and a conversation being followed each ask; asked at once, they are given the one asking under way.
 */
describe('what is running, asked of the program', () => {
  test('asked by several at once is one process, and the next asking is a new one', async () => {
    let asked = 0
    let answer: (running: Running) => void = () => {}
    const runs = new Runs({
      spawn: () => {
        throw new Error('nothing is started by asking')
      },
      screen: headless,
      program: {
        ...PROGRAM,
        supports: async () => ({ ok: true, missing: null, tells: true, lists: true }),
        active: () => {
          asked += 1
          return new Promise<Running>((done) => (answer = done))
        },
      },
    })
    const together = [runs.running('/bin/claude'), runs.running('/bin/claude'), runs.running('/bin/claude')]
    await new Promise((done) => setTimeout(done, 1))
    answer({ known: true, active: [] })
    expect(await Promise.all(together)).toEqual([{ known: true, active: [] }, { known: true, active: [] }, { known: true, active: [] }])
    expect(asked).toBe(1)
    const next = runs.running('/bin/claude')
    await new Promise((done) => setTimeout(done, 1))
    answer({ known: false, why: 'failed' })
    expect(await next).toEqual({ known: false, why: 'failed' })
    expect(asked).toBe(2)
  })
})

describe('a place’s list read again', () => {
  const one = { ok: true, sessions: [{ id: 'a', label: 'x' }], others: [], running: [] } as unknown as Listing
  test('the same list is the same, and any difference is not', () => {
    expect(sameListing(one, structuredClone(one))).toBe(true)
    expect(sameListing(one, { ...one, sessions: [{ id: 'a', label: 'y' }] } as unknown as Listing)).toBe(false)
  })
})
