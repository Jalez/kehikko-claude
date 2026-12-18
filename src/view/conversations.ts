import type { HeaderItemInput } from 'kehikot-module-protocol'
import { hereWords } from 'kehikot-agent-kit/page/conversations'

/**
 * The conversations connected to the kehikko on screen, said in two places: a bar on the page when there
 * are none, and a View menu in the container's header when there are. The rule and the menu are the agent
 * kit's (`kehikot-agent-kit/page/conversations`), the same in every agent module; what is this module's is
 * its words: Claude Code, and the command a person types in it (/kehikot-here), and the toggle for its status line.
 */

export * from 'kehikot-agent-kit/page/conversations'

export const { HERE_COMMAND, NONE_CONNECTED, STARTED_HERE, disconnectedLine } = hereWords('Claude Code', '/kehikot-here')

export const STATUS_LINE = 'status-line'
export const STATUS_LINE_LABEL = 'Status line in sessions'

/** "Status line in sessions", for the View menu beside it; nothing while the setting is not known. Takes effect at a session's next start or wake. */
export function statusLineToggle(checked: boolean | null): HeaderItemInput[] {
  return checked === null ? [] : [{ kind: 'toggle', id: STATUS_LINE, label: STATUS_LINE_LABEL, checked }]
}
