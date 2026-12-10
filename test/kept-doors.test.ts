import { describe, expect, test } from 'bun:test'
import { mkdtempSync, realpathSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { keptDoorsRead, lastHanded, writeKeptConfig, type SessionDoor } from '../doorConfig.ts'
import { flushKept } from '../keptTexts.ts'

/*
 * Jalez/kehikko#691: the doors a conversation starts with when the host did not hand any in time — the last ones it was
 * handed, each with its key — and the kept file they come from, written only when they change.
 */

const HOST = 'http://127.0.0.1:4170'
const TOKEN = 't'.repeat(43)

describe('the doors a conversation was last handed', () => {
  test('on the starting host’s stable address, with the host’s door and this module’s own, every one with its key', () => {
    const kept: SessionDoor[] = [{ module: '', name: 'notes', url: `http://127.0.0.1:4171/m/kehikot.notes/mcp?kehikot-place=${TOKEN}`, transport: 'http' }]
    const doors = lastHanded(kept, HOST, TOKEN)!
    expect(doors.map((door) => door.name).sort()).toEqual(['kehikko', 'kehikko-claude', 'notes'])
    for (const door of doors) {
      expect(new URL(door.url).origin).toBe(HOST)
      expect(new URL(door.url).searchParams.get('kehikot-place')).toBe(TOKEN)
    }
  })

  test('the host’s own door kept under its name stays the one', () => {
    const kept: SessionDoor[] = [{ module: '', name: 'kehikko', url: `${HOST}/mcp?kehikot-place=${TOKEN}`, transport: 'http' }]
    expect(lastHanded(kept, HOST, TOKEN)!.filter((door) => door.name === 'kehikko')).toHaveLength(1)
  })

  test('no starting host: the kept doors as they are, or none', () => {
    expect(lastHanded([], null, TOKEN)).toBeNull()
  })

  test('kept again as they were, the file is not written again', async () => {
    const dir = join(realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-claude-kept-'))), 'session')
    const doors: SessionDoor[] = [{ module: 'kehikko', name: 'kehikko', url: `${HOST}/mcp?kehikot-place=${TOKEN}`, transport: 'http' }]
    const file = await writeKeptConfig(doors, dir)
    await flushKept()
    const first = statSync(file).mtimeMs
    await Bun.sleep(20)
    await writeKeptConfig(doors, dir)
    await flushKept()
    expect(statSync(file).mtimeMs).toBe(first)
    expect((await keptDoorsRead(dir)).map((door) => door.url)).toEqual([doors[0]!.url])
  })
})
