import { describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
// @ts-expect-error: plain JavaScript, shared in shape with the host's dev/scoreboard/budgets.mjs.
import { judge, loadBudgets, ratchet, said } from '../dev/scoreboard/budgets.mjs'

/* The budgets this module holds (dev/scoreboard/budgets.json): what a performance change won, kept won. */

const ROOT = join(import.meta.dir, '..')

describe('the budgets', () => {
  test('a session’s screen is within its budgets', () => {
    /* Its own process: the heap it reads is the screens' alone. */
    const out = execFileSync(process.execPath, [join(ROOT, 'dev/screen-memory.ts'), '120', '10', 'after', 'json'], { cwd: ROOT, encoding: 'utf8' })
    const measured = JSON.parse(out.trim().split('\n').at(-1)!)
    const verdict = judge(loadBudgets(), 'screen', measured)
    console.log(said(verdict, 'screen'))
    expect(verdict.rows.length).toBeGreaterThan(0)
    expect(verdict.over).toBe(0)
  }, 60_000)

  test('a budget only goes down', () => {
    const base = { budgets: [{ id: 'a', source: 's', reading: 'r', max: 3, history: [{ max: 3 }] }] }
    expect(ratchet(base, base)).toEqual([])
    expect(ratchet(base, { budgets: [{ ...base.budgets[0], max: 2, history: [{ max: 3 }, { max: 2 }] }] })).toEqual([])
    expect(ratchet(base, { budgets: [{ ...base.budgets[0], max: 4, history: [{ max: 3 }, { max: 4 }] }] })[0]).toContain('only goes down')
    expect(ratchet(base, { budgets: [] })[0]).toContain('never removed')
    expect(ratchet(base, { budgets: [{ ...base.budgets[0], max: 2 }] })[0]).toContain('last line of its history')
  })

  test('this checkout’s budgets keep each one’s max as the last line of its history', () => {
    const budgets = loadBudgets()
    expect(ratchet(budgets, budgets)).toEqual([])
  })
})
