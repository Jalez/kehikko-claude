import { wakeMessages, type MessageReadResult } from 'kehikot-module-protocol'
import type { AskedHost, DeliveryState } from 'kehikot-module-protocol/serve'

/**
 * The asks delivery makes of the host for a session's messages, kept from repeating an answer it already has (#548).
 *
 * Monitor saw this module ask `messages.read` 231 times in 2 minutes, 226 of them answered as the one before, and
 * the host checked this server's pass behind every one (`server-pass`, 239 times). Two of the repeats are this
 * module's own to stop, without a newer protocol:
 *
 * - **A refusal is asked again every look.** The protocol's loop marks a session whose ask failed (a token the host
 *   no longer holds, a project it refuses, no host answering) to be asked at its next look, every
 *   `WAKE_EVERY_MS`, for as long as the session is listed. Here a failed ask is answered from memory until its
 *   backoff is up: `RETRY_FIRST_MS`, doubling, at most `RETRY_MOST_MS`. A knock (the host is up, and messages
 *   changed) asks again at once.
 * - **An asleep session is asked at every knock.** Its conversation has ended; a message waiting for it resumes it,
 *   which waits for the newest message to settle anyway. Its answer with nothing to wake it is reused for
 *   `ASLEEP_REUSE_MS`, however many knocks come for the project.
 *
 * The take (`unread: true`, which moves the host's cursor) is always asked: it is made only to type or resume.
 * Nothing is written anywhere: all of it is memory, gone with the process.
 */

/** The first wait after a failed ask, in ms; it doubles with each failure in a row. */
export const RETRY_FIRST_MS = 10_000
/** The longest wait after failed asks, in ms: the protocol's own safety interval. */
export const RETRY_MOST_MS = 5 * 60_000
/** How long an asleep session's answer with nothing to wake it is reused, in ms: the protocol's `ASLEEP_EVERY_MS`. */
export const ASLEEP_REUSE_MS = 30_000

type Read = (token: string, unread: boolean) => Promise<AskedHost<'messages.read'>>

interface Memory {
  failures: number
  retryAt: number
  failed: AskedHost<'messages.read'> | null
  /** The last answer that found nothing to wake the session, and when. */
  quiet: { at: number; said: AskedHost<'messages.read'> } | null
}

export interface QuietReads {
  read: Read
  /** The host knocked: failed asks may be made again at once. */
  knocked(): void
  /** How many asks reached the host (tests). */
  readonly asked: number
}

export function quietReads(read: Read, stateOf: (token: string) => DeliveryState | undefined, now: () => number = Date.now): QuietReads {
  const memory = new Map<string, Memory>()
  let asked = 0
  const of = (token: string): Memory => {
    let one = memory.get(token)
    if (!one) memory.set(token, (one = { failures: 0, retryAt: 0, failed: null, quiet: null }))
    return one
  }
  const failed = (one: Memory, said: AskedHost<'messages.read'>): AskedHost<'messages.read'> => {
    one.failures += 1
    one.retryAt = now() + Math.min(RETRY_MOST_MS, RETRY_FIRST_MS * 2 ** (one.failures - 1))
    one.failed = said
    one.quiet = null
    return said
  }
  return {
    get asked() {
      return asked
    },
    knocked() {
      for (const one of memory.values()) one.retryAt = 0
    },
    async read(token, unread) {
      const one = of(token)
      if (!unread) {
        if (one.failed && now() < one.retryAt) return one.failed
        if (one.quiet && now() - one.quiet.at < ASLEEP_REUSE_MS && stateOf(token) === 'asleep') return one.quiet.said
      }
      asked += 1
      let said: AskedHost<'messages.read'>
      try {
        said = await read(token, unread)
      } catch (error) {
        return failed(one, { ok: false, why: error instanceof Error ? error.message : String(error) })
      }
      if (!said.ok) return failed(one, said)
      one.failures = 0
      one.failed = null
      /* A take spends what waited; a peek that found nothing to wake the session may be reused while it sleeps. */
      one.quiet = !unread && wakeMessages(said.data as MessageReadResult).length === 0 ? { at: now(), said } : null
      if (memory.size > 2000) memory.delete(memory.keys().next().value!)
      return said
    },
  }
}
