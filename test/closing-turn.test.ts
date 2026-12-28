import { expect, test } from 'bun:test'
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Runs, headless } from '../live.ts'
import { PROGRAM, recordDirs } from '../program.ts'
import { born, flushRecord } from '../record.ts'
import { rereadRecord } from '../recordStorage.ts'

test('an adopted decision survives its own tool result, closing reply and restart (#1191)', async () => {
  const project = realpathSync(mkdtempSync(join(tmpdir(), 'claude-closing-')))
  const session = crypto.randomUUID()
  const token = crypto.randomUUID()
  const folder = recordDirs(project)[0]!
  mkdirSync(folder, { recursive: true })
  let now = Date.now()
  function say(type: string, content: unknown) {
    const row = { type, sessionId: session, timestamp: new Date(now).toISOString(), message: { role: type, content } }
    appendFileSync(join(folder, session + '.jsonl'), JSON.stringify(row) + '\n')
  }
  say('user', 'Check the release')
  const place = { epic: 'auth', parts: [], kehikko: { key: 'k1a2b3c4' } }
  expect(born(project, place, session, token).ok).toBe(true)
  async function start() {
    const runs = new Runs({
      program: { ...PROGRAM, active: async () => ({ known: true, active: [] }) },
      spawn: () => { throw Error('unexpected launch') },
      now: () => now, port: () => 9, doors: async () => [], place: async () => null,
      screen: headless, every: null, watchEvery: null, meterEvery: null,
    })
    runs.know(project)
    await runs.recovered(project)
    return runs
  }
  let runs = await start()
  async function pending() {
    await runs.readCutOffs(project, true)
    return runs.activity(project).filter(row => row.event === 'needs-decision').map(row => row.id)
  }
  now += 1000
  expect(runs.tellAdopted(token, 'needs-decision', 'Release?')).toBeTruthy()
  const initial = await pending()
  expect(initial).toHaveLength(1)
  now += 1
  await runs.context('PostToolUse', session, token)
  say('user', [{ type: 'tool_result', tool_use_id: 'tell', content: 'Noted' }])
  expect(await pending()).toEqual(initial)
  // Claude's next model call is still part of the asking turn.
  expect(PROGRAM.signal('PostToolUse')).toBe('working')
  now += 4000
  say('assistant', 'Waiting for your decision.')
  expect(await pending()).toEqual(initial)
  await flushRecord()
  await rereadRecord(project)
  runs = await start()
  expect(await pending()).toEqual(initial)
  // The host treats a bare :decision as turn-scoped and retires it on later activity.
  expect(initial[0]).toMatch(new RegExp('^' + session + ':decision:.+$'))

  now += 1000
  expect(runs.tellAdopted(token, 'needs-decision', 'Release?')).toBeTruthy()
  await runs.context('UserPromptSubmit', session, token, 'Check another branch')
  expect(runs.tellAdopted(token, 'done', 'Checked')).toBeTruthy()
  const both = await pending()
  expect(both).toHaveLength(2)
  expect(both).toContain(initial[0]!)
  const other = both.find(id => id !== initial[0])!
  const code = (id: string) => runs.activity(project).find(row => row.id === id)!.detail.split(' ')[4]!
  await runs.context('UserPromptSubmit', session, token, 'reply ' + code(initial[0]!) + ' Yes')
  expect(await pending()).toEqual([other])
  await runs.context('UserPromptSubmit', session, token, 'cancel ' + code(other))
  expect(await pending()).toEqual([])
  await flushRecord()
  await rereadRecord(project)
  runs = await start()
  expect(await pending()).toEqual([])
  const closed = runs.activity(project).filter(row => both.includes(row.id))
  expect(closed.map(row => [row.state, row.detail]).sort()).toEqual([['done', 'answered'], ['done', 'cancelled']])
})
