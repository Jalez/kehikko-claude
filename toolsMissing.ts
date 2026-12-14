/**
 * A session that reached Kehikot through this module's message tools, told once how to bring Kehikot's own back
 * (Jalez/kehikko#801).
 *
 * `send_message` and `read_messages` here are the fallback for a session that does not have Kehikot's own door's
 * tools. A session can lose them while that door answers: Claude Code asks a server for its tool list once, and when
 * that one ask fails it shows the server as "connected, but listing their tools failed" and never asks again. A
 * Root session went hours without close_run, start_in_space or read_orchestration that way, its messages still going
 * through here. Claude Code has no way for a server to make it list again; `/mcp reconnect kehikko` at its prompt does,
 * and for a session it runs this module types that itself once the session is idle (`reviveDoors` in live.ts, `deadDoor.ts`).
 *
 * So the first time a session's message call through here is answered — Kehikot is up — the answer carries that line,
 * worded for the case it is about, since a session with its tools may use these too. Once per session for this
 * process: a restart is told on its own (`restarted.ts`).
 */

export const RECONNECT_KEHIKKO =
  'If Kehikot’s own tools (mcp__kehikko__…, such as close_run, start_in_space, read_orchestration) are missing from your tools, '
  + 'Kehikot’s door is answering — this call went through — but Claude Code stopped listing it and does not ask again by itself: '
  + 'when this session runs in Kehikot, Kehikot types /mcp reconnect kehikko at your prompt itself once you are idle there; '
  + 'otherwise tell the person to type it, which brings them back.'

/** Sessions already told, by their token. Bounded: the oldest is forgotten first. */
const told = new Set<string>()
const KEEP = 1000

/** The line to add to a message tool's answer: once per session, only when Kehikot answered. */
export function toolsMissingNote(token: string | null, answered: boolean): string | null {
  if (!token || !answered || told.has(token)) return null
  told.add(token)
  if (told.size > KEEP) told.delete(told.values().next().value!)
  return RECONNECT_KEHIKKO
}
