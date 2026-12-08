import { readAnswered, type Answered } from './places.ts'

/**
 * What a person answered about a conversation another process has open
 * ("Open a copy anyway", "Leave it"), by project and conversation, kept
 * across reloads and restarts of the page — so that a place whose
 * conversation is open in a terminal asks once, not on every visit.
 *
 * `localStorage`, unlike `held`: the question came back on every open of the
 * app because the answer lived only in the component. Each answer names the
 * other process (pid and start time), so it lapses by itself when that
 * process ends; one found lapsed is forgotten. Every access is in a `try`: a
 * page without storage asks as before.
 */
const NAME = 'kehikot.claude.elsewhere'

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function load(scope: string): Record<string, Answered> {
  const found: Record<string, Answered> = {}
  try {
    const raw = storage()?.getItem(`${NAME}:${scope}`)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return found
    for (const [session, stored] of Object.entries(parsed)) {
      const one = readAnswered(stored)
      if (one) found[session] = one
    }
  } catch {
    /* Nothing kept. */
  }
  return found
}

export const answers = {
  read(scope: string, session: string): Answered | null {
    return load(scope)[session] ?? null
  },
  /** Keep it, or with null forget it. */
  keep(scope: string, session: string, value: Answered | null): void {
    const all = load(scope)
    if (value) all[session] = value
    else if (!(session in all)) return
    else delete all[session]
    try {
      if (Object.keys(all).length) storage()?.setItem(`${NAME}:${scope}`, JSON.stringify(all))
      else storage()?.removeItem(`${NAME}:${scope}`)
    } catch {
      /* No room: it is asked again next time, as before. */
    }
  },
}
