import { afterAll, describe, expect, spyOn, test } from 'bun:test'
import * as fs from 'node:fs'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { listing } from '../doors.ts'
import { Runs, headless } from '../live.ts'
import { placeKey } from '../place.ts'
import { recordDirs } from '../program.ts'
import { attach, flushRecord } from '../record.ts'

/*
 * The page's place listing (`api.place`) is asked often, and asked of every conversation the place holds. On a work
 * computer with a handful of live sessions, many projects and an antivirus that scans every file opened or changed,
 * each synchronous read and write of the record on that path held this process's one thread: the host saw the module
 * stop answering for seconds at a time. The listing reads the record from memory and touches the disk for nothing
 * synchronously, whatever the number of conversations.
 */

const SYNC = ['readFileSync', 'writeFileSync', 'renameSync', 'existsSync', 'statSync', 'lstatSync', 'realpathSync', 'readdirSync', 'mkdirSync', 'mkdtempSync', 'openSync', 'accessSync', 'chmodSync', 'copyFileSync', 'unlinkSync', 'rmSync'] as const

/** Every synchronous filesystem call made while `run` runs, by name. */
async function syncCalls(run: () => Promise<unknown>): Promise<Record<string, number>> {
  const spies = SYNC.map((name) => [name, spyOn(fs, name)] as const)

  try {
    await run()
    return Object.fromEntries(spies.map(([name, spy]) => [name, spy.mock.calls.length]).filter(([, count]) => (count as number) > 0))
  } finally {
    for (const [, spy] of spies) spy.mockRestore()
  }
}

const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const PLACE = { epic: 'big', parts: ['one'], kehikko: { key: 'main' }, kehikkoName: 'Main', space: [{ id: 'big', name: 'Big' }, { id: 'one', name: 'One' }] }

/** A project whose one place holds `count` conversations, each with a transcript. */
async function projectWith(count: number): Promise<string> {
  const project = realpathSync(mkdtempSync(join(tmpdir(), `kehikko-claude-listing-${count}-`)))
  made.push(project)
  const [dir] = recordDirs(project)
  mkdirSync(dir!, { recursive: true })
  for (let n = 1; n <= count; n++) {
    writeFileSync(join(dir!, `${id(n)}.jsonl`), `${JSON.stringify({ type: 'user', message: { content: `work ${n}` } })}\n`)
    attach(project, PLACE, id(n), { label: `work ${n}` })
  }
  await flushRecord()
  return project
}

describe('the place listing, over many conversations', () => {
  for (const count of [10, 50]) {
    test(`touches the disk for nothing synchronously, at ${count} conversations`, async () => {
      const project = await projectWith(count)
      const runs = new Runs({ spawn: () => { throw new Error('nothing is started by listing') }, screen: headless })
      const key = placeKey(PLACE)
      /* The first listing of a project may read its record (once, asynchronously); the ones after read memory. */
      const first = await listing(project, key, runs)
      expect(first.ok).toBe(true)
      const started = performance.now()
      const calls = await syncCalls(() => listing(project, key, runs))
      const took = performance.now() - started
      console.log(`listing over ${count} conversations: ${took.toFixed(1)} ms, sync fs calls ${JSON.stringify(calls)}`)
      expect(calls).toEqual({})
    })
  }
})
