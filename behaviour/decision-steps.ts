import { replyThroughShell, askForBranch, decisionLifecycle, decisionSession, decisionTerminal, decisionPair, decisionStepsFor } from 'kehikot-agent-kit/behaviour/decision-steps'
import { promptShell } from '../test/decisionDoor.ts'
import { answer } from '../doors.ts'
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-agent-kit/behaviour/gherkin'
import { typedMessages } from 'kehikot-module-protocol'
import { Runs, headless, rememberPlaced } from '../live.ts'
import { ID } from '../manifest.ts'
import { PROGRAM } from '../program.ts'
import { rereadRecord } from '../recordStorage.ts'
import { born, flushRecord, readPlaces, markSession } from '../record.ts'
import type { ClaudeWorld } from './world.ts'

async function questions(w: ClaudeWorld) {
  const { session, project, history, open } = decisionSession(w, expect, born, readPlaces)
  let time = Date.now()
  const make = () => new Runs(decisionTerminal(PROGRAM, headless, () => time))
  let runs = make()
  const live = await open((request, viewer) => runs.open(request, viewer))
  const token = live.token!
  const signal = (event: string) => expect(runs.heard(live.id, live.secret, event)).toBe(true)
  const ask = () => {
    signal('UserPromptSubmit')
    expect(runs.tellFinished(token, 'needs-decision', 'Proceed?', ['Yes', 'No'])).toBeTruthy()
    // The model resumes after tell_finished to write the same turn's closing reply (#1191).
    time += 1
    signal('PostToolUse')
    expect(live.state).toBe('working')
    expect(live.told?.event).toBe('needs-decision')
    time += 4000
    signal('Stop')
    return live.decision!.id
  }
  const first = ask()
  const second = ask()
  const inbox = async () => {
    await runs.readCutOffs(project, true)
    return runs.activity(project)
  }
  const pending = async () => (await inbox()).filter(row => row.event === 'needs-decision')
  const pair = decisionPair(expect, 'kehikot.inbox', ID, session, first, second, pending)
  const { code, message } = pair
  const chat = (text: string) => runs.context('UserPromptSubmit', session, token, text)
  return {
    ...decisionLifecycle({
      expect, pair, first, second, chat, pending, history,
      now: () => time, advance: ms => { time += ms },
      rows: inbox,
      branch: () => askForBranch(token, project, rememberPlaced, answer),
      async restart(recover) {
        await flushRecord()
        await rereadRecord(project)
        runs = make()
        if (!recover) return
        runs.know(project)
        await runs.recovered(project)
      },
      async deliver() { expect(await runs.deliver(session, typedMessages([message]), [message])).toBe('submitted') },
      receive: reply => runs.received(token, [reply]),
      flush: flushRecord,
    }),
    async unrelated() {
      runs.type(live, 'New task\r')
      signal('UserPromptSubmit')
      runs.tellFinished(token, 'done', '')
      time += 1000
      signal('Stop')
      time += 60_000
      runs['heardPrompt'](session, time)
      await runs.readCutOffs(project, true)
      const report = { ...message, from: { ...message.from, person: false }, body: `reply ${await code(first)} Yes` }
      const framed = typedMessages([report])
      expect(await runs.deliver(session, framed, [report])).toBe('submitted')
      // The simulated clock advances through the turn, but the terminal releases keys on a real timer.
      for (let n = 0; live.holding && n < 100; n++) await Bun.sleep(10)
      expect(live.holding).toBeNull()
      await chat(framed)
      time += 1000
      signal('UserPromptSubmit')
      runs.tellFinished(token, 'done', '')
      time += 1000
      signal('Stop')
      runs.received(token, [{ ...message, answerItem: undefined }, { ...message, to: { project: true } }])
    },
    reply: () => replyThroughShell({ ...promptShell, expect, token, project, session, second, code, rememberPlaced }),
  }
}

export const decisionSteps = defineSteps<ClaudeWorld>(step => {
  const legacy = new WeakMap<ClaudeWorld, string>()
  step('Claude has a saved question from before question ids', async w => {
    const id = w.conversation('Legacy')
    legacy.set(w, id)
    expect(born(w.project, { epic: 'auth', parts: [], kehikko: { key: 'k1a2b3c4' } }, id, null).ok).toBe(true)
    expect(markSession(w.project, id, entry => {
      entry.decision = { at: 123, text: 'Proceed?', choices: ['Yes', 'No'] }
      entry.token = 'a'.repeat(43)
      return true
    }).ok).toBe(true)
    await flushRecord()
    await rereadRecord(w.project)
  })
  step('Claude asks another question after restart', async w => {
    const runs = new Runs({ program: PROGRAM, spawn: () => { throw new Error('unexpected launch') }, screen: headless, every: null, watchEvery: null })
    runs.know(w.project)
    await runs.recovered(w.project)
    expect(runs.tellAdopted('a'.repeat(43), 'needs-decision', 'Proceed?')).toBeTruthy()
    await flushRecord()
    await rereadRecord(w.project)
  })
  step('both have stable addresses and the original choices survive a disk reload', w => {
    const read = readPlaces(w.project)
    if (!read.ok) throw new Error(read.error)
    const entry = read.value.sessions[legacy.get(w)!]!
    expect(entry.decisions).toHaveLength(2)
    expect(entry.decisions![0]).toEqual({ at: 123, text: 'Proceed?', choices: ['Yes', 'No'], id: 'legacy-123' })
    expect(entry.decision?.id).toBe(entry.decisions![1]!.id)
    expect(entry.decision?.id).not.toBe('legacy-123')
  })
  const cases = new WeakMap<ClaudeWorld, Awaited<ReturnType<typeof questions>>>()
  step('Claude has asked the same question twice', async w => { cases.set(w, await questions(w)) })
  decisionStepsFor(step, cases)
})
