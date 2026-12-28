import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-agent-kit/behaviour/gherkin'

import { placeKey } from '../place.ts'
import { assign, disconnect, isDetached, ownOf, readPlaces } from '../record.ts'
import type { ClaudeWorld } from './world.ts'
import { rows } from '../dev/rows.ts'
import { PROGRAM, spaceRunFlags, permissionModes, firstPrompt } from '../program.ts'
import { skillDeclarations } from '../skills.ts'

// CLI arguments and host controls are observable without opening an account.
export class ProgramWorld {
  id = ''
  args: string[] = []
  events: string[] = []
  controls: (typeof rows)[number] = rows[0]!
  text = ''
  async end() {
    this.events.length = 0
    this.args.length = 0
  }
}

const launchSteps = defineSteps<ProgramWorld>(step => {
  // Start and resume the selected conversation
  step("a new Claude Code conversation", w => {
    w.id = PROGRAM.newId()
    expect(PROGRAM.isId(w.id)).toBe(true)
  })
  step("I start Auth", w => {
    w.args = PROGRAM.fresh(w.id, 'Auth', 'Fix login')
  })
  step("the initial launch uses the Claude Code start arguments", w => {
    expect(w.args).toEqual(['--session-id', w.id, 'Fix login', '--name', 'Auth'])
  })
  step("I reopen the recorded conversation", w => {
    w.args = PROGRAM.resume(w.id, 'Auth')
  })
  step("the launch selects its exact session", w => {
    expect(w.args).toEqual(['--resume', w.id, '--name', 'Auth'])
  })

  // Prepare without changing the project
  step("the host requests a read-only launch", w => {
    w.args = PROGRAM.readOnly!()
  })
  step("the launch uses the Claude Code read-only controls", w => {
    expect(w.args).toEqual(['--permission-mode', 'plan', '--disallowedTools=Edit,Write,MultiEdit,NotebookEdit,Bash,ExitPlanMode'])
  })

  // Follow the turn through a request for help
  step("Claude Code reports activity, a request and the end of the turn", w => {
    w.events = ['UserPromptSubmit', 'PermissionRequest', 'Stop']
  })
  step("the conversation works, needs me and finishes in order", w => {
    expect(w.events.map(event => PROGRAM.signal(event))).toEqual(['working', 'needs-you', 'finished'])
  })

  // Use a supported space setting and fall back on older versions
  step("Claude Code advertises acceptEdits", w => {
    w.text = '--permission-mode <mode> (choices: "plan", "acceptEdits")'
  })
  step("a space requests acceptEdits", w => {
    w.args = spaceRunFlags('acceptEdits', { modes: permissionModes(w.text) })
  })
  step("the requested mode is passed", w => {
    expect(w.args).toEqual(["--permission-mode", "acceptEdits"])
  })
  step("an older copy advertises no modes", w => {
    w.text = 'usage'
  })
  step("the launch leaves the program default alone", w => {
    expect(w.args).toEqual([])
  })

  // Find a conversation by its first real prompt
  step("the record begins with internal context", w => {
    w.text = JSON.stringify({ type: 'user', isMeta: true, message: { content: 'Internal context' } })
  })
  step("I ask to fix login", w => {
    w.text += '\n' + JSON.stringify({ type: 'user', message: { content: 'Fix login' } })
  })
  step("my words identify the conversation", w => {
    expect(firstPrompt(w.text)).toBe('Fix login')
  })

  // Find the placement skill in Claude Code
  step("a local module address", w => {
    w.text = 'http://127.0.0.1:8120'
  })
  step("the module lists its skills", w => {
    w.args = skillDeclarations(w.text).map(skill => skill.name)
  })
  step("I can choose kehikot-here", w => {
    expect(w.args).toContain('kehikot-here')
  })
})

const menuSteps = defineSteps<ProgramWorld>(step => {
  // Choose another conversation and control context
  step("the introduction is open beside a build conversation", w => {
    w.controls = rows[0]!
  })
  step("I inspect the conversation menu", w => {
    const menu = w.controls.header.find(item => item.id === 'conversation')
    if (menu?.kind !== 'switch') throw Error('Missing chooser')
    w.args = menu.options.map(option => option.label)
  })
  step("I can switch, start or disconnect and inspect the notes", w => {
    expect(w.args).toEqual(['Write the intro', 'Fix the build', 'New conversation', 'Disconnect this conversation'])
    expect(w.controls.header).toContainEqual(expect.objectContaining({ id: 'told' }))
  })
  step("I can compact while clearing requires confirmation", w => {
    expect(w.controls.footer).toContainEqual(expect.objectContaining({ id: 'compact' }))
    expect(w.controls.footer).toContainEqual(expect.objectContaining({ id: 'clear', confirm: true }))
  })

  // Connect an unplaced conversation
  step("a new conversation, not connected yet", w => {
    w.controls = rows.find(row => row.name === 'a new conversation, not connected yet')!
  })
  step("I inspect the footer", w => {
    w.args = w.controls.footer.map(item => item.id)
  })
  step("the footer offers copy-here", w => {
    expect(w.controls.footer.find(item => item.id === 'copy-here')).toMatchObject({ copy: { plain: '/kehikot-here' } })
  })

  // Recover after the project moves
  step("the session ended, its folder renamed", w => {
    w.controls = rows.find(row => row.name === 'the session ended, its folder renamed')!
  })
  step("the footer offers restart-moved and dismiss-moved and resume", w => {
    expect(w.args).toEqual(expect.arrayContaining(["restart-moved", "dismiss-moved", "resume"]))
  })

  // Inspect a failed installation and retry
  step("nothing connected, the program missing", w => {
    w.controls = rows.find(row => row.name === 'nothing connected, the program missing')!
  })
  step("the footer offers install-log and try-again", w => {
    expect(w.args).toEqual(expect.arrayContaining(["install-log", "try-again"]))
  })
})

export const programSteps = [...launchSteps, ...menuSteps]

const auth = { epic: 'auth', parts: [], kehikko: { key: 'k1a2b3c4' }, kehikkoName: 'Development' }

function record(project: string) {
  const result = readPlaces(project)
  if (!result.ok) throw Error(result.error)
  return result.value
}

export const connectionSteps = defineSteps<ClaudeWorld>(step => {
  step('I disconnect the own conversation in Auth', w => {
    const id = ownOf(record(w.project), placeKey(auth))
    if (!id) throw Error('Auth has no conversation')
    const result = disconnect(w.project, id)
    if (!result.ok) throw Error(result.error)
  })
  step('Auth has no owner and the disconnected session is kept', w => {
    const places = record(w.project)
    expect(ownOf(places, placeKey(auth))).toBeNull()
    expect(Object.keys(places.sessions).filter(id => isDetached(places, id))).toHaveLength(1)
  })
  step('I reconnect the detached session as the own conversation', w => {
    const places = record(w.project)
    const id = Object.keys(places.sessions).find(id => isDetached(places, id))
    if (!id) throw Error('Missing detached conversation')
    const result = assign(w.project, auth, id, { own: true })
    if (!result.ok) throw Error(result.error)
    expect(isDetached(result.value, id)).toBe(false)
  })
})

import { deliveryOf, type Runs } from '../live.ts'
import type { askHost } from 'kehikot-module-protocol/serve'

export const deliverySteps = defineSteps<ProgramWorld>(step => {
  step('a child asks its idle parent a question', w => { w.id = 'parent' })
  step('the host notifies the parent twice', w => exerciseDelivery(w, false))
  step('the claim response is lost and delivery restarts', w => exerciseDelivery(w, true))
  step('the module rejects the claim before input and restarts', w => exerciseDelivery(w, 'rejected'))
  step('the host releases the question for one submitted turn', w => {
    expect(w.events).toEqual(['claim', 'rejected', 'claim', 'type', 'submitted'])
  })
  step('the parent submits one turn', w => { expect(w.events).toEqual(['claim', 'type', 'submitted']) })
  step('the uncertain claim is never typed again', w => { expect(w.events).toEqual(['claim']) })
})

async function exerciseDelivery(w: ProgramWorld, restart: boolean | 'rejected') {
  let now = Date.now()
  const you = { module: 'kehikot.claude', session: w.id, place: { parts: [] } }
  const question = { id: 7, choices: [], kind: 'question', body: 'Which branch?', at: new Date(now - 60000).toISOString(),
    from: { ...you, session: 'child' }, to: { session: you } }
  let claimed = false
  const host = async (_: string, { delivery }: { delivery?: { action: string; ids?: number[] } }) => {
    const messages = claimed ? [] : [question]
    if (delivery?.action === 'claim') {
      expect(delivery.ids).toEqual([7])
      w.events.push('claim')
      claimed = true
      if (restart === true) throw new Error('lost response')
    } else if (delivery && delivery.action !== 'preview') w.events.push(delivery.action)
    if (delivery?.action === 'rejected') claimed = false
    return { ok: true, data: { you, messages, unread: messages.length, delivery: { supported: true, claim: claimed ? 'once' : undefined } } }
  }
  const start = () => deliveryOf({ answersOnly: new Set(), deliver() {
    if (restart === 'rejected' && w.events.length === 1) return 'rejected'
    w.events.push('type')
    return 'submitted'
  } } as unknown as Runs,
    () => {}, () => [{ key: w.id, token: 'token', own: true, state: 'idle', wake: true, act: false }], host as unknown as typeof askHost, () => now)
  let loop = start()
  for (let i = 0; i < 2; i++) {
    await loop.tick()
    now += 10000
    await loop.tick()
    if (restart) loop = start()
  }
}
