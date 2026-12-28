import { adoption, agentManifest, conversationHelp, DELIVER_PATH, terminalGuidance } from 'kehikot-agent-kit/serve/module'
import pkg from './package.json'
import { ID, NOTICES } from './ids.ts'
import { SETTINGS } from './settings.ts'
import { EVENTS } from './events.ts'
import intro from './intro.json'

export { ID, NOTICES, DELIVER_PATH }
export const VERSION: string = pkg.version
export const PREFERRED_PORT = 8010
export const ADOPT = adoption('/')
export const HELP = conversationHelp('Claude Code', '/', {
  rules: ['When you adopt a pull request into a space, Kehikot itself may ask which conversation worked on it, file that one under the space if it belongs to no other place, and start a new one with a brief for a task you started. No agent or other module can.'],
  reply: 'tell_finished says how a turn ended: done, research, or a decision for you, asked in its reply; answer each question in the Inbox or in the session.',
})

export const MANIFEST = agentManifest({
  id: ID, version: VERSION, intro, notices: NOTICES, events: EVENTS, settings: SETTINGS, help: HELP,
  name: 'Claude', display: 'Claude Code', program: 'Claude Code', icon: 'brand:claude',
  summary: 'A terminal holding the Claude Code session that belongs to this space and this kehikko.',
  guidance: terminalGuidance('a Claude Code',
    ' Placing this module on a kehikko '
    + 'starts nothing by itself: a place with no session asks its person which of the project’s sessions to carry '
    + 'on with (or a new one) when the project has any, and a session already open in another process is asked '
    + 'about rather than copied.'),
  agentSessions: { loadsSkills: true, skillPrefix: '/' },
  reads: 'Claude Code runs in plan mode with Edit, Write, MultiEdit, NotebookEdit, Bash and ExitPlanMode refused, on every start and resume; its Kehikot doors list it only tools that read.',
  delivery: { name: 'Claude', program: 'Claude Code' },
  setup: { name: 'Claude', program: 'Claude Code', cli: 'claude' },
  adopt: ADOPT,
})
