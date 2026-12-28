import type { CutKind } from './cutoff.ts'
import { sessionListing, type Row as SessionRow, type Listing as SessionList } from 'kehikot-agent-kit/serve/session-listing'
import * as live from './live.ts'
import * as program from './program.ts'
import * as record from './record.ts'
import * as keys from './place.ts'
import * as meter from './meter.ts'
import { inRecordedFolders } from './runFolder.ts'
import { placeSpace } from './spaces.ts'
import { enabled } from './hook.ts'

export { runOf, DOING } from 'kehikot-agent-kit/serve/session-listing'
export type Row = SessionRow<meter.Context>
export type Listing = SessionList<meter.Context>

export const view = sessionListing<live.Run, program.Recorded, meter.Context, live.Runs, program.Program, CutKind>(
  live, program, record, keys, inRecordedFolders(program.PROGRAM), placeSpace, meter, {
    windowField: 'windowFromClaudeCode',
    resolveRoot: record.projectRootLater,
    prime: record.primePlaces,
    learn(runs, one) { if (one.title) runs.learnTitle(one.id, one.title) },
    followLabel: (one, kept) => live.nameKept(one, kept?.title),
    title: (_runs, _id, one, kept) => live.nameKept(one, kept?.title),
    origin: entry => (entry.task || entry.startedBy === 'space' ? 'Space run' : entry.startedBy === 'person' ? 'Started by you' : entry.seen ? 'Connected from Claude Code' : 'Origin unknown') + ' · recorded ' + entry.added,
    hook: enabled,
  },
)
export const { FOLDERED, contextSaid, besides, ordered, listing, lookedIn } = view
