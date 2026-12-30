import { sessionTools } from 'kehikot-agent-kit/serve/session-tools'
import { theRuns } from './live.ts'
import * as manifest from './manifest.ts'
import * as protocol from './doorProtocol.ts'
import { WHERE } from './record.ts'
import { view } from './sessionListing.ts'
import { toolsMissingNote } from './toolsMissing.ts'

export type { Rpc } from 'kehikot-agent-kit/serve/session-tools'
export const mcp = sessionTools(view, theRuns, manifest, protocol, WHERE, {
  messaging: { host: process.env.KEHIKOT_HOST, door: process.env.KEHIKOT_MESSAGE_DOOR },
  adopt: manifest.ADOPT,
  moduleName: 'Claude',
  note: toolsMissingNote,
  guard: { scope: 'call', blocked: token => theRuns().isolatedToken(token), message: 'The terminal switched conversations. Reopen the intended chat.' },
  details: '`runningElsewhere` is on a session Claude Code is running in a process this module did not start: '
    + 'kind `background` is attached to when it is opened here (no second process), anything else is open in a '
    + 'terminal or an editor and its person is asked before a copy is started. '
    + '`context`, when its transcript (or, for one started from the module, its own status line) says it, is how full its '
    + 'context window is: `tokens` of `window` and `percent`, as Claude Code’s own status line counts them; about where '
    + 'Claude Code compacts it by itself and `compactsSoon` near there; the model; the `cost` so far when Claude Code '
    + 'reported one (`live` from its status line); and how often it was `compacted`. How the window splits into system '
    + 'prompt, tools and messages is Claude Code’s own /context, and is not here. ',
})
