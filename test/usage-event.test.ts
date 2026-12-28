import { expect, spyOn, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { ClaudeWorld } from '../behaviour/world.ts'
import { Runs, headless } from '../live.ts'
import { rereadRecord } from '../recordStorage.ts'
import { born, flushRecord } from '../record.ts'
import { EVENTS } from '../events.ts'

test('only the reporting conversation is out of usage, through the last full window', async () => {
  const world = new ClaudeWorld()
  let now = 1700000000000
  const make = () => new Runs({ now: () => now, spawn: () => { throw Error('unexpected launch') }, screen: headless, every: null, watchEvery: null })
  let runs = make()
  try {
    const projectPath = world.project
    const place = { epic: 'auth', parts: [], kehikko: { key: 'k1a2b3c4' }, kehikkoName: 'Development' }
    const session = randomUUID()
    const token = randomUUID()
    born(projectPath, place, session, token)
    spyOn(runs, 'startedOf').mockReturnValue({ projectPath, projectId: null, place })
    const rows = () => runs.activity(projectPath).filter(row => row.event === 'out-of-usage')
    const report = (used_percentage: number) => runs.heardStatus(session, token, { session_id: session, rate_limits: {
      five_hour: { used_percentage, resets_at: 1700000060 }, seven_day: { used_percentage, resets_at: 1700000120 },
    } })
    expect(EVENTS.some(e => e.id === 'out-of-usage')).toBe(true)
    expect(report(99)).toBe(true)
    expect(rows()).toHaveLength(0)
    expect(report(100)).toBe(true)
    expect(rows().map(row => row.session)).toEqual([session])
    expect(runs.activity(projectPath + '/other')).toHaveLength(0)
    report(90)
    await flushRecord()
    runs.endAll()
    await rereadRecord(projectPath)
    runs = make()
    now += 60000
    await runs.readCutOffs(projectPath, true)
    expect(rows()).toHaveLength(1)
    now += 60000
    expect(rows()).toHaveLength(0)
    report(100)
    expect(rows()).toHaveLength(0)
  } finally { runs.endAll(); await world.end() }
})
