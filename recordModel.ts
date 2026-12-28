import { foldersOf } from './folders.ts'
import type { AgentSettings } from 'kehikot-agent-kit/serve/settings'
import { ID } from './ids.ts'
import { recordModel, type Places as RecordPlaces, type SessionEntry as Session } from 'kehikot-agent-kit/record/model'
import type { CutKind } from './cutoff.ts'

export { besideOf, FILE, NO_PROJECT, PLACE_TOKEN, type KeptDecision, type PlaceEntry, type Result } from 'kehikot-agent-kit/record/model'
export type Places = RecordPlaces<CutKind>
export type SessionEntry = Session<CutKind>

export interface Settings extends AgentSettings {
  /** Give a session started here this module's own status line when the person has none (default on). */
  statusLine: boolean
  /** The permission mode a conversation Kehikot starts for a space runs in (settings.ts, `SPACE_RUN_YOURS` for the person's own). */
  spaceRunMode: string
}

export const { empty, tidy, WHERE } = recordModel<CutKind>(ID, {
  kinds: ['ended', 'stopped'],
  extraFields({ folders: raw, startedBy, exhausted }) {
    const folders = foldersOf(raw)
    return {
      ...(folders.length ? { folders } : {}),
      ...(startedBy === 'space' || startedBy === 'person' ? { startedBy } : {}),
      ...(exhausted && Number.isFinite(exhausted.since) && Number.isFinite(exhausted.reset)
        ? { exhausted: { since: exhausted.since, reset: exhausted.reset } } : {}),
    }
  },
  legacyDecision: decision => ({ choices: [], ...decision }),
})
