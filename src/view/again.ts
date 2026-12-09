import type { Listing } from '../../doors.ts'

/**
 * How long, in ms, the page waits after the server first says the list changed (the feed's `sessions`, a session
 * that came to exist) before it reads the list again: everything said in that time is one read. A listing names
 * every conversation of the project, and in a project with hundreds of spaces a burst of news was a burst of reads.
 */
export const AGAIN_AFTER_MS = 120

/** Whether two reads of a place's list say the same: then the one already held is kept, and nothing is drawn again. */
export function sameListing(a: Listing, b: Listing): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}
