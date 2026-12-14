import { closeSync, fstatSync, openSync, readdirSync, readSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * A session whose Kehikot door went dead, brought back with Claude Code's own `/mcp reconnect` (Jalez/kehikko#801).
 *
 * ## The failure
 *
 * When Kehikot restarts, Claude Code reconnects each HTTP door. If listing a door's tools then fails three times in
 * a row (on 2026-12-14 08:58: ECONNRESET in the first second after the host came back), Claude Code closes the
 * transport, shows the door as "connected, but listing their tools failed", and never sends it another request. No
 * server can reach it: `notifications/tools/list_changed` goes on a stream it no longer holds. The tools stay gone
 * until somebody types `/mcp reconnect kehikko`, which until now was the person, after every restart.
 *
 * ## How it is seen
 *
 * Claude Code writes what each door does into its own log, one JSON line per event with the conversation's id:
 * `~/Library/Caches/claude-cli-nodejs/<working folder, every other character a dash>/mcp-logs-<door>/<start>.jsonl`.
 * A door is dead for a conversation when the newest `Failed to fetch tools` there is later than the newest
 * `Successfully connected`, the line every working (re)connection writes. It reads only, and only the end of the
 * newest files. A version that writes nothing there is never seen as dead, so nothing is typed.
 *
 * ## What is done
 *
 * `Runs` types `/mcp reconnect <door>` at the session's prompt (`reviveDoors` in live.ts), only while it is idle there
 * with nothing typed, through the same `typeAtPrompt` that Compact and Clear use. That happens at most once per
 * failure and never twice within `REVIVE_QUIET_MS`, so a reconnect that fails again is not retried in a loop: once
 * per Kehikot restart. Each one is logged.
 */

/** Claude Code's log folder for one door of the conversations started in `cwd`. */
export function doorLogDir(cwd: string, door: string, home = homedir()): string {
  return join(home, 'Library', 'Caches', 'claude-cli-nodejs', cwd.replace(/[^A-Za-z0-9]/g, '-'), `mcp-logs-${door}`) // kehikot-storage: allow reading Claude Code's own MCP logs, never written
}

const FAILED = 'Failed to fetch tools'
const CONNECTED = 'Successfully connected'

/**
 * When the door went dead for conversation `session`, by the log's lines (ms since the epoch), or null: it did not,
 * or it connected since. Pure. Lines that do not parse, or are another conversation's, are passed over.
 */
export function deadSince(lines: readonly string[], session: string): number | null {
  let failed = 0
  let connected = 0
  for (const line of lines) {
    if (!line.includes(session) || (!line.includes(FAILED) && !line.includes(CONNECTED))) continue
    let said: { debug?: unknown; error?: unknown; timestamp?: unknown; sessionId?: unknown }
    try {
      said = JSON.parse(line)
    } catch {
      continue
    }
    if (said.sessionId !== session) continue
    const at = typeof said.timestamp === 'string' ? Date.parse(said.timestamp) : NaN
    if (!Number.isFinite(at)) continue
    const text = String(said.debug ?? said.error ?? '')
    if (text.startsWith(FAILED)) failed = Math.max(failed, at)
    else if (text.startsWith(CONNECTED)) connected = Math.max(connected, at)
  }
  return failed > connected ? failed : null
}

/** How much of the end of each file is read: Claude Code writes a few lines per reconnection. */
const TAIL_BYTES = 256 * 1024
/** How many of the newest files: one per Claude Code process started in the folder. */
const NEWEST = 3

/** The last lines of the newest log files of a door, oldest first. Nothing when there are none. Never throws. */
export function readDoorLog(dir: string): string[] {
  let names: string[]
  try {
    names = readdirSync(dir).filter((name) => name.endsWith('.jsonl'))
  } catch {
    return []
  }
  const newest = names
    .map((name) => {
      try {
        return { name, at: statSync(join(dir, name)).mtimeMs }
      } catch {
        return null
      }
    })
    .filter((one): one is { name: string; at: number } => one !== null)
    .sort((a, b) => b.at - a.at)
    .slice(0, NEWEST)
  const lines: string[] = []
  for (const { name } of newest.reverse()) lines.push(...tailOf(join(dir, name)))
  return lines
}

function tailOf(file: string): string[] {
  let fd: number | null = null
  try {
    fd = openSync(file, 'r')
    const size = fstatSync(fd).size
    const from = Math.max(0, size - TAIL_BYTES)
    const buffer = Buffer.alloc(size - from)
    readSync(fd, buffer, 0, buffer.length, from)
    const text = buffer.toString('utf8')
    /* A cut first line is not a line. */
    return (from > 0 ? text.slice(text.indexOf('\n') + 1) : text).split('\n').filter(Boolean)
  } catch {
    return []
  } finally {
    if (fd !== null) closeSync(fd)
  }
}

/** When the newest log file of a door last changed, or 0: read again only when this moves. Never throws. */
export function doorLogStamp(dir: string): number {
  try {
    let newest = 0
    for (const name of readdirSync(dir)) if (name.endsWith('.jsonl')) newest = Math.max(newest, statSync(join(dir, name)).mtimeMs)
    return newest
  } catch {
    return 0
  }
}

/** No second reconnect typed into one session within this long: once per Kehikot restart, never a loop. */
export const REVIVE_QUIET_MS = 10 * 60_000

/**
 * Whether to type the reconnect now, for a door dead since `dead`: not already typed for that failure, and not within
 * `REVIVE_QUIET_MS` of the last one typed. Pure.
 */
export function shouldRevive(dead: number | null, last: { failure: number; at: number } | undefined, now: number): boolean {
  if (dead === null) return false
  if (!last) return true
  return dead > last.failure && now - last.at >= REVIVE_QUIET_MS
}
