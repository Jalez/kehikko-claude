import { RESEARCH_COMPLETE_EVENT, TURN_EVENTS } from 'kehikot-module-protocol'

/**
 * The Inbox events this module declares (protocol 2.31.0, `events` in the manifest): kept apart
 * from research.ts, which reads files, because the page imports the manifest.
 *
 * They are the protocol's turn events (2.55.0, `TURN_EVENTS`), the same in every agent module:
 * "Research complete" (`done`, the host's "Answer" sound, as since 2.33.0), and the `attention` ones
 * a turn's end can be — "Needs your decision" (the agent asked a question with `tell_finished`),
 * "Action refused" (auto mode's permission check refused something: `PermissionDenied`) and
 * "Stopped without finishing" (a stall). An older host strips `sound` and plays its own default.
 */
export const RESEARCH_EVENT = RESEARCH_COMPLETE_EVENT
export const OUT_OF_USAGE = 'out-of-usage'
export const EVENTS = [...TURN_EVENTS, { id: OUT_OF_USAGE, says: 'Out of usage', state: 'attention' as const }]
export const EVENT_IDS: readonly string[] = EVENTS.map((one) => one.id)
