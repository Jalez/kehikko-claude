import { describe, expect, test } from 'bun:test'
import { mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { deadSince, doorLogDir, doorLogStamp, readDoorLog, REVIVE_QUIET_MS, shouldRevive } from '../deadDoor.ts'

/**
 * Jalez/kehikko#801: after a Kehikot restart Claude Code can stop listing the kehikko door for good ("connected, but
 * listing their tools failed"). These are the lines it wrote for one such session on 2026-12-14, and what is read
 * from them.
 */
const S = 'e2f4105a-0c2e-4e5d-9c1e-8943d79074e1'
const OTHER = '61f7de37-0000-4000-8000-000000000000'
const real = [
  `{"debug":"Successfully connected (transport: http) in 48ms","timestamp":"2026-12-14T08:58:27.585Z","sessionId":"${S}","cwd":"/p"}`,
  `{"debug":"HTTP transport closed/disconnected, attempting automatic reconnection","timestamp":"2026-12-14T08:58:47.377Z","sessionId":"${S}","cwd":"/p"}`,
  `{"debug":"Successfully connected (transport: http) in 3659ms","timestamp":"2026-12-14T08:58:50.865Z","sessionId":"${S}","cwd":"/p"}`,
  `{"error":"Failed to fetch tools: SdkError dialing http://127.0.0.1:4170 (CONNECTION_CLOSED)","timestamp":"2026-12-14T08:58:51.705Z","sessionId":"${S}","cwd":"/p"}`,
  `{"debug":"HTTP reconnection successful after 6976ms (attempt 1)","timestamp":"2026-12-14T08:58:54.314Z","sessionId":"${S}","cwd":"/p"}`,
]

describe('deadSince', () => {
  test('a failure to list after the last connection is a dead door, whatever "reconnection successful" says after it', () => {
    expect(deadSince(real, S)).toBe(Date.parse('2026-12-14T08:58:51.705Z'))
  })
  test('connected again after the failure (the person or Kehikot reconnected): not dead', () => {
    expect(deadSince([...real, `{"debug":"Successfully connected (transport: http) in 40ms","timestamp":"2026-12-14T09:10:00.000Z","sessionId":"${S}"}`], S)).toBeNull()
  })
  test('another conversation’s lines, a broken line, or no failure at all: not dead', () => {
    expect(deadSince(real, OTHER)).toBeNull()
    expect(deadSince(['{not json ' + S, real[0]!], S)).toBeNull()
    expect(deadSince([], S)).toBeNull()
  })
})

describe('reading the log', () => {
  test('the folder is Claude Code’s: its cache, the working folder with every other character a dash, the door’s name', () => {
    expect(doorLogDir('/Users/me/Projects/kehikko', 'kehikko', '/Users/me')).toBe('/Users/me/Library/Caches/claude-cli-nodejs/-Users-me-Projects-kehikko/mcp-logs-kehikko')
    expect(doorLogDir('/a/b.c_d', 'kehikko', '/h')).toBe('/h/Library/Caches/claude-cli-nodejs/-a-b-c-d/mcp-logs-kehikko')
  })
  test('the newest files are read, oldest first; a folder that is not there reads as nothing, stamped 0', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kehikot-claude-dead-door-'))
    writeFileSync(join(dir, 'a.jsonl'), real.slice(0, 3).join('\n') + '\n')
    writeFileSync(join(dir, 'b.jsonl'), real.slice(3).join('\n') + '\n')
    writeFileSync(join(dir, 'notes.txt'), 'not a log')
    utimesSync(join(dir, 'a.jsonl'), 100, 100)
    utimesSync(join(dir, 'b.jsonl'), 200, 200)
    expect(readDoorLog(dir)).toEqual(real)
    expect(deadSince(readDoorLog(dir), S)).not.toBeNull()
    expect(doorLogStamp(dir)).toBe(200_000)
    expect(readDoorLog(join(dir, 'gone'))).toEqual([])
    expect(doorLogStamp(join(dir, 'gone'))).toBe(0)
  })
})

describe('shouldRevive', () => {
  test('a new failure, once; the same failure never again; a later one only after the quiet time', () => {
    expect(shouldRevive(null, undefined, 0)).toBe(false)
    expect(shouldRevive(5, undefined, 0)).toBe(true)
    expect(shouldRevive(5, { failure: 5, at: 0 }, REVIVE_QUIET_MS * 10)).toBe(false)
    expect(shouldRevive(9, { failure: 5, at: 0 }, REVIVE_QUIET_MS - 1)).toBe(false)
    expect(shouldRevive(9, { failure: 5, at: 0 }, REVIVE_QUIET_MS)).toBe(true)
  })
})
