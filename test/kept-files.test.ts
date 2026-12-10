import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { KeptFiles } from '../keptFiles.ts'

/*
 * The store every file of this module's goes through (keptFiles.ts): what is in memory is what is true, read once,
 * written later, whole, one write after another.
 */

const scratch = mkdtempSync(join(tmpdir(), 'kehikko-claude-kept-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))
let n = 0
const fileIn = () => {
  const dir = join(scratch, `d${(n += 1)}`)
  mkdirSync(dir)
  return join(dir, 'kept.json')
}

/** A store of numbers whose writes can be held at the door: each write waits for `gate` before it is made. */
function store(options: { quietMs?: number; watch?: boolean } = {}) {
  const begun: string[] = []
  let gate: Promise<void> = Promise.resolve()
  const kept = new KeptFiles<{ n: number }>(
    {
      parse: (text) => JSON.parse(text),
      empty: () => ({ n: 0 }),
      text: (value) => `${JSON.stringify(value)}\n`,
      unreadable: (file) => `${file} is not JSON`,
      prepare: async (file) => {
        begun.push(file)
        await gate
        await mkdir(dirname(file), { recursive: true })
      },
      prepareSync: () => {},
      failed: () => {},
    },
    { watch: false, ...options },
  )
  return { kept, begun, hold: (until: Promise<void>) => (gate = until) }
}

const until = async (done: () => boolean, ms = 2_000) => {
  const end = Date.now() + ms
  while (!done() && Date.now() < end) await new Promise((r) => setTimeout(r, 10))
  return done()
}

describe('writes', () => {
  test('a burst of changes is one write, of the last of them, after the quiet', async () => {
    const { kept } = store({ quietMs: 20 })
    const file = fileIn()
    for (let i = 1; i <= 100; i += 1) kept.set(file, { n: i })
    expect(kept.writes).toBe(0)
    expect(kept.peek(file)).toEqual({ ok: true, value: { n: 100 } })
    expect(await until(() => kept.writes > 0)).toBe(true)
    await kept.flush()
    expect(kept.writes).toBe(1)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ n: 100 })
  })

  test('are made one after another, in order: a write asked while one is under way waits for it, and the last asked is what stays', async () => {
    const { kept, begun, hold } = store()
    const file = fileIn()
    let open!: () => void
    hold(new Promise<void>((r) => (open = r)))
    const first = kept.setNow(file, { n: 1 })
    await until(() => begun.length === 1)
    /* The first write is held mid-way; a second is asked. */
    hold(Promise.resolve())
    const second = kept.setNow(file, { n: 2 })
    await new Promise((r) => setTimeout(r, 20))
    expect(begun.length).toBe(1)
    open()
    await Promise.all([first, second])
    expect(begun.length).toBe(2)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ n: 2 })
  })

  test('are whole: a temporary file renamed over the old one, none left behind; the same again is no write', async () => {
    const { kept } = store()
    const file = fileIn()
    writeFileSync(file, '{"n":0}\n')
    await kept.read(file)
    const writing = kept.setNow(file, { n: 7 })
    /* While a write is under way, the file is either all old or all new. */
    for (let i = 0; i < 20; i += 1) {
      const text = readFileSync(file, 'utf8')
      expect(['{"n":0}\n', '{"n":7}\n']).toContain(text)
      await Promise.resolve()
    }
    await writing
    expect(readFileSync(file, 'utf8')).toBe('{"n":7}\n')
    expect(readdirSync(dirname(file))).toEqual(['kept.json'])
    const writes = kept.writes
    await kept.setNow(file, { n: 7 })
    expect(kept.writes).toBe(writes)
  })
})

describe('reads', () => {
  test('one read however many ask at once, then memory', async () => {
    const { kept } = store()
    const file = fileIn()
    writeFileSync(file, '{"n":3}\n')
    const all = await Promise.all(Array.from({ length: 20 }, () => kept.read(file)))
    expect(new Set(all.map((one) => JSON.stringify(one)))).toEqual(new Set(['{"ok":true,"value":{"n":3}}']))
    expect(kept.parses).toBe(1)
    kept.readSync(file)
    expect(kept.parses).toBe(1)
  })

  test('a change from outside is read again when the folder says so; one made here is not taken for one', async () => {
    const { kept } = store({ watch: true })
    const file = fileIn()
    await kept.setNow(file, { n: 1 })
    const parses = kept.parses
    /* This store's own write is known by its stamp: nothing is read back. */
    await new Promise((r) => setTimeout(r, 150))
    expect(kept.parses).toBe(parses)
    writeFileSync(file, '{"n":42}\n')
    expect(await until(() => kept.peek(file)?.ok === true && (kept.peek(file) as { value: { n: number } }).value.n === 42)).toBe(true)
  })

  test('a file that does not parse is held as unreadable, and is not written over', async () => {
    const { kept } = store()
    const file = fileIn()
    writeFileSync(file, '{ not json')
    expect((await kept.read(file)).ok).toBe(false)
    expect(readFileSync(file, 'utf8')).toBe('{ not json')
  })
})
