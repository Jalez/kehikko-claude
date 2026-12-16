/*
 * This module's budgets (`budgets.json`): a ceiling for each number a performance change improved, held on every pull
 * request and only ever lowered. `judge` and `ratchet` are the host's (Jalez/kehikko dev/scoreboard/budgets.mjs), with
 * the parts about the host's files and benches left out.
 *
 *     bun dev/screen-memory.ts 120 10 after json > now.json
 *     node dev/scoreboard/budgets.mjs screen now.json          judge what was measured (test/budgets.test.ts does this)
 *     node dev/scoreboard/budgets.mjs ratchet <base.json>      this checkout's budgets.json against the one it changes
 *
 * Only down: a budget is never removed, its `max` never rises, and each new `max` is a line of its `history`.
 */
import { appendFileSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const BUDGETS = fileURLToPath(new URL('budgets.json', import.meta.url))
export const loadBudgets = (file = BUDGETS) => JSON.parse(readFileSync(file, 'utf8'))

/** Each budget of one source judged against what was measured: `{ rows, over }`. Unmeasured fails too. */
export function judge(budgets, source, measured) {
  const rows = []
  for (const budget of budgets.budgets.filter((one) => one.source === source)) {
    const value = measured[budget.reading]
    const verdict = typeof value !== 'number' || !Number.isFinite(value) ? 'unmeasured' : value > budget.max ? 'over' : 'within'
    rows.push({ ...budget, value: typeof value === 'number' ? value : null, verdict })
  }
  return { rows, over: rows.filter((row) => row.verdict !== 'within').length }
}

/** A judgement as Markdown. */
export function said({ rows, over }, title) {
  const mark = { within: '✓ within', over: '✗ OVER', unmeasured: '✗ not measured' }
  return [
    `## Budgets (${title}): ${over ? `${over} over` : 'every number within its budget'}`,
    '',
    '| number | now | budget | |',
    '|---|---:|---:|---|',
    ...rows.map((row) => `| ${row.name} (\`${row.reading}\`) | ${row.value ?? '—'} ${row.unit} | ${row.max} ${row.unit} | ${mark[row.verdict]} |`),
  ].join('\n')
}

/** A change to the budgets judged against the list it changes: every way it could let a number go up. */
export function ratchet(base, head) {
  const problems = []
  const byId = new Map(head.budgets.map((one) => [one.id, one]))
  for (const was of base.budgets) {
    const now = byId.get(was.id)
    if (!now) {
      problems.push(`${was.id}: removed; a budget is never removed`)
      continue
    }
    if (now.max > was.max) problems.push(`${was.id}: max ${was.max} → ${now.max}; a budget only goes down`)
    if (now.reading !== was.reading || now.source !== was.source) problems.push(`${was.id}: now measures ${now.source}:${now.reading}, not ${was.source}:${was.reading}`)
  }
  for (const now of head.budgets) {
    const last = now.history?.at(-1)
    if (!last || last.max !== now.max) problems.push(`${now.id}: max ${now.max} is not the last line of its history (${last ? last.max : 'none'})`)
  }
  return problems
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [command, arg] = process.argv.slice(2)
  const budgets = loadBudgets()
  const summary = (text) => {
    console.log(text)
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`)
  }
  if (command === 'ratchet') {
    const problems = ratchet(JSON.parse(readFileSync(arg, 'utf8')), budgets)
    summary(problems.length ? `## Budgets only go down: ${problems.length} problem(s)\n\n${problems.map((one) => `- ${one}`).join('\n')}` : '## Budgets only go down: every budget held or lowered')
    if (problems.length) process.exit(1)
  } else if (command) {
    const verdict = judge(budgets, command, JSON.parse(readFileSync(arg, 'utf8')))
    summary(said(verdict, command))
    if (verdict.over) process.exit(1)
  } else {
    console.error('usage: node dev/scoreboard/budgets.mjs <source> <measured.json> | ratchet <base.json>')
    process.exit(2)
  }
}
