import { LIMITS, type FooterLevel } from 'kehikot-module-protocol'
import { limitsWords, type Level, type Limits } from '../../usage.ts'
import { chatControls, type FooterItemInput, clip, footerItems as items, sessionItem as sessionWithMarks, type FooterState as State, type FooterWords } from 'kehikot-agent-kit/page/footer'
import { contextWords, costSaid, tokensSaid, type Context } from '../../meter.ts'
import { HERE_COMMAND, NONE_CONNECTED, STARTED_HERE } from './conversations.ts'
import { MARKS } from './places.ts'

export { FOOT, SAID_MS, WORKING, doorsWords, STATE_WORDS, clip, contextLevel } from 'kehikot-agent-kit/page/footer'
export type FooterState = Omit<State<Context>, 'line'> & {
  line: (NonNullable<State<Context>['line']> & { limits: Limits | null; now: number }) | null
}
export const COMPACT_MEANS = 'Compact: Claude Code’s own /compact, typed at the prompt — the conversation so far is summarised, and the window holds the summary.'
export const CLEAR_MEANS = 'Clear: Claude Code’s own /clear, typed at the prompt — a new conversation starts here. This one is kept and can be reopened.'
export const USAGE_TICK_MS = 30_000
const tip = (text: string) => clip(text, LIMITS.FOOTER_TOOLTIP)
const USAGE_LEVEL: Record<Level, FooterLevel> = { ok: 'normal', near: 'warn', at: 'critical' }

const words: FooterWords<Context> = {
  program: 'Claude Code', runs: 'Claude', compactMeans: COMPACT_MEANS, clearMeans: CLEAR_MEANS,
  hereCommand: HERE_COMMAND, noneConnected: NONE_CONNECTED, startedHere: STARTED_HERE,
  marks: MARKS, contextWords, tokensSaid, costSaid,
}

export const sessionItem = (session: NonNullable<FooterState['session']>) => sessionWithMarks(session, MARKS)

/** Claude's account-wide allowance appears between the model and the command buttons. */
export function footerItems(state: FooterState): FooterItemInput[] {
  const { line } = state
  const extra: FooterItemInput[] = []
  if (line) {
    const usage = limitsWords(line.limits, line.now)
    if (usage) {
      extra.push({
        kind: 'meter',
        id: 'usage',
        label: usage.which === 'week' ? 'Week' : '5h',
        value: Math.min(1, Math.max(0, usage.used / 100)),
        level: USAGE_LEVEL[usage.level],
        text: clip([`${Math.floor(usage.used)}%`, usage.stale ?? usage.hoursNear].filter(Boolean).join(' · '), LIMITS.FOOTER_METER_TEXT),
        tooltip: tip(usage.title.replace(/\n/g, '. ')),
        align: 'end',
        optional: true,
      })
    }
  }
  return items({ ...state, line: line && { ...line, extra } }, words)
}

/** The account allowance is already in the conversation panel's context line. */
export function conversationSurfaces(state: FooterState, drawsFooter: boolean) {
  const { header, footer } = chatControls(footerItems(state).filter(item => item.id !== 'usage'))
  return { controls: header, footer: drawsFooter ? footer : null }
}
