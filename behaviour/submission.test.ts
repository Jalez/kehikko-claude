import { expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Runs } from '../live.ts'
import { settingsWritten, writeSettings } from '../recordStorage.ts'

for (const change of ['none', 'permission', 'wake off', 'session', 'terminal', 'owner', 'paste error', 'Enter error']) {
  test('message between paste and Enter — ' + change, async () => {
    const projectPath = mkdtempSync(join(tmpdir(), 'submission-'))
    const writes: string[] = []
    const released: string[] = []
    let owner = true
    const run = {
      projectPath, what: 'session', id: 'target', settled: 'target', ended: false,
      secret: null, status: 'idle', statusAt: Date.now(), typedAt: 0,
      prompt: { chars: 0, sentAt: 0 }, holding: null as string[] | null,
      screen: { input: () => writes.length ? 'Question?' : null },
      pty: { write(text: string) {
        writes.push(text)
        if (text === '\r') {
          if (change === 'Enter error') throw Error('uncertain Enter')
          return
        }
        if (change === 'paste error') throw Error('uncertain paste')
        if (change === 'permission') run.status = 'waiting'
        if (change === 'wake off') writeSettings(projectPath, { wakeOnMessages: false })
        if (change === 'session') run.settled = 'replacement'
        if (change === 'terminal') run.pty = { write: data => { writes.push(data) } }
        if (change === 'owner') owner = false
        if (change === 'none' || change === 'permission') run.holding!.push('person')
      } },
    }
    const runs = Object.assign(Object.create(Runs.prototype), {
      runOf: () => run, deliveryOwner: () => owner, wakeHeld: new Map(),
      isolated: new Map(), wokeFor: new Map(), now: Date.now, log() {},
      type: (_run: unknown, data: string) => released.push(data),
    })
    const outcome = await runs.deliver(run.id, 'Question?')
    await Bun.sleep(150)
    if (change === 'wake off') await settingsWritten(projectPath)
    expect(writes[0]).toContain('Question?')
    expect(writes.slice(1)).toEqual(change === 'none' || change === 'Enter error' ? ['\r'] : [])
    expect(outcome).toBe(change === 'none' ? 'submitted' : 'unknown')
    expect(released).toEqual(change === 'none' || change === 'permission' ? ['person'] : [])
    expect(runs.wokeFor.size).toBe(change === 'none' ? 1 : 0)
  })
}
