import { sessionRecords } from 'kehikot-agent-kit/record/sessions'
import { ID } from './ids.ts'
import { change, readPlaces } from './recordStorage.ts'

export { currentAt, listedAt, isCleared, isDetached, type NamedPlace } from 'kehikot-agent-kit/record/sessions'
export { PLACE_TOKEN, FILE, WHERE, type PlaceEntry, type SessionEntry, type KeptDecision, type Settings, type Places, type Result } from './recordModel.ts'
export { readPlaces, primePlaces, readSettings, readRefusedFolders, writeSettings, settingsWritten, flushRecord, rereadRecord, recordWrites, IGNORE, recordParses, projectRoot, projectRootLater } from './recordStorage.ts'

export const {
  sessionsAt, recordedIds, attach, rekey, follow, stayDetached,
  homeOf, placeAt, ownOf, isPlaceless, byToken, unassigned,
  ignore, born, assign, sighted, tokenFor, detach, rename,
  disconnect, note, markSession, markSessions, readsOnly, startedForSpace,
  recordedFolder,
} = sessionRecords(ID, { readPlaces, change }, { retireIds: true, durableViews: true, explicitHomeOnly: true })
