import { describe, expect, test } from 'bun:test'
import { Terminal } from '@xterm/headless'
import { SerializeAddon } from '@xterm/addon-serialize'
import { SPILL, spilling, type SpillSizes } from '../screen.ts'

/* A run's screen holds the older lines that scrolled past as text (screen.ts). What a returning
   viewer is given must be what an emulator holding all of them as cells gives: the same lines,
   with the same colours, in the same order, nothing twice. */

const make = (cols: number, rows: number, scrollback: number) => {
  const terminal = new Terminal({ cols, rows, scrollback, allowProposedApi: true })
  const serializer = new SerializeAddon()
  terminal.loadAddon(serializer as never)
  return { terminal, serializer }
}

const written = (terminal: { write(data: string, done?: () => void): void }, data: string) => new Promise<void>((done) => terminal.write(data, done))

/** What a viewer sees after it is given `out`: each line's text and the colours and styles of each cell. */
async function seen(out: string, cols: number, rows: number): Promise<string[]> {
  const { terminal } = make(cols, rows, 100_000)
  await written(terminal, out)
  const buffer = terminal.buffer.active
  const lines: string[] = []
  for (let y = 0; y < buffer.length; y++) {
    const line = buffer.getLine(y)!
    let cells = ''
    for (let x = 0; x < cols; x++) {
      const cell = line.getCell(x)!
      cells += `${cell.getChars() || ' '}${cell.getFgColorMode()}.${cell.getFgColor()}.${cell.getBgColor()}.${cell.isBold()}${cell.isDim()}${cell.isInverse()}|`
    }
    lines.push(`${line.isWrapped ? '+' : ''}${cells}`)
  }
  const cursor = `${buffer.cursorX},${buffer.cursorY},${buffer.type}`
  terminal.dispose()
  return [...lines, cursor]
}

/** What the viewer is given ends with every line the emulator holding them all gives, and has at most one batch of older ones before them. */
async function same(out: { reference: string; spilled: string }, cols: number, rows: number, sizes: SpillSizes = SMALL) {
  const want = await seen(out.reference, cols, rows)
  const got = await seen(out.spilled, cols, rows)
  expect(got.length).toBeGreaterThanOrEqual(want.length)
  /* At most one batch more: what scrolled past since the last one, over `margin`, and what one write added. */
  expect(got.length - want.length).toBeLessThanOrEqual(sizes.spillAt)
  /* The emulator holding every line may have cut its oldest line off from the start it wrapped from; this keeps
     the line whole, so the first line of the two is the same but for being marked a continuation. */
  const unwrapped = (lines: string[]) => [lines[0]?.replace(/^\+/, ''), ...lines.slice(1)]
  expect(unwrapped(got.slice(got.length - want.length))).toEqual(unwrapped(want))
}

const SMALL: SpillSizes = { kept: 300, hot: 100, spillAt: 50, margin: 30 }

async function both(sizes: SpillSizes, cols: number, rows: number, feed: (write: (data: string) => Promise<void>, resize: (c: number, r: number) => void) => Promise<void>) {
  const reference = make(cols, rows, sizes.kept)
  const kept = make(cols, rows, sizes.hot)
  const screen = spilling(kept.terminal as never, kept.serializer, sizes)
  await feed(
    async (data) => {
      await written(reference.terminal, data)
      await written(screen, data)
    },
    (c, r) => {
      reference.terminal.resize(c, r)
      screen.resize(c, r)
    },
  )
  const out = { reference: reference.serializer.serialize(), spilled: screen.serialize(), held: screen.held(), rows: reference.terminal.rows }
  reference.terminal.dispose()
  screen.dispose()
  return out
}

const coloured = (n: number, cols: number) => `\x1b[38;5;${n % 200}m${n % 7 === 0 ? '\x1b[1m' : ''}line ${n} ${'·'.repeat((n * 13) % (cols - 12))}\x1b[0m\r\n`

describe('a screen that holds old lines as text', () => {
  test('gives back exactly what an emulator holding every line gives', async () => {
    const cols = 60
    const out = await both(SMALL, cols, 20, async (write) => {
      for (let n = 0; n < 900; n += 1) await write(coloured(n, cols))
      await write('\x1b[32mprompt> \x1b[0mtyped')
    })
    expect(out.held.lines).toBeGreaterThan(0)
    await same(out, cols, 20)
  })

  test('keeps a line that wrapped whole, and a colour that runs across lines', async () => {
    const cols = 40
    const out = await both(SMALL, cols, 12, async (write) => {
      for (let n = 0; n < 400; n += 1) {
        /* Long lines wrap; every third leaves its colour set over the line break. */
        await write(`\x1b[3${n % 7}m${n % 3 === 0 ? '' : ''}${String(n).padStart(4, '0')} ${'x'.repeat((n * 17) % 110)}${n % 3 === 0 ? '' : '\x1b[0m'}\r\n`)
      }
    })
    await same(out, cols, 12)
  })

  test('written a chunk at a time, as a pty says it', async () => {
    const cols = 80
    const stream = Array.from({ length: 1200 }, (_, n) => coloured(n, cols)).join('')
    const out = await both(SMALL, cols, 24, async (write) => {
      for (let at = 0; at < stream.length; at += 997) await write(stream.slice(at, at + 997))
    })
    await same(out, cols, 24)
  })

  test('a screen made taller pulls lines back down, and they are not given twice', async () => {
    const cols = 50
    const out = await both(SMALL, cols, 10, async (write, resize) => {
      for (let n = 0; n < 300; n += 1) await write(coloured(n, cols))
      resize(cols, 25)
      for (let n = 300; n < 320; n += 1) await write(coloured(n, cols))
    })
    await same(out, cols, 25)
  })

  test('clearing the scrollback forgets what was held as text', async () => {
    const cols = 50
    const out = await both(SMALL, cols, 10, async (write) => {
      for (let n = 0; n < 300; n += 1) await write(coloured(n, cols))
      await write('\x1b[H\x1b[2J\x1b[3J')
      for (let n = 0; n < 5; n += 1) await write(`after ${n}\r\n`)
    })
    expect(out.spilled).not.toContain('line 1 ')
    await same(out, cols, 10)
  })

  test('the other screen (a full-screen program) on top', async () => {
    const cols = 50
    const out = await both(SMALL, cols, 10, async (write) => {
      for (let n = 0; n < 300; n += 1) await write(coloured(n, cols))
      await write('\x1b[?1049h\x1b[Hfull screen\r\nprogram')
    })
    await same(out, cols, 10)
  })

  test('keeps the newest lines it was asked to, and never fewer', async () => {
    const out = await both(SMALL, 40, 10, async (write) => {
      for (let n = 0; n < 2000; n += 20) await write(Array.from({ length: 20 }, (_, i) => `row ${n + i}\r\n`).join(''))
    })
    const lines = (await seen(out.spilled, 40, 10)).filter((one) => one.startsWith('r'))
    expect(out.spilled).toContain('row 1999')
    expect(lines.length).toBeGreaterThanOrEqual(SMALL.kept + 10)
    expect(lines.length).toBeLessThanOrEqual(SMALL.kept + 10 + SMALL.spillAt)
  })

  test('at the sizes a run uses, a full scrollback is held in far less than as cells', async () => {
    const cols = 120
    const out = await both(SPILL, cols, 40, async (write) => {
      const stream = Array.from({ length: 6000 }, (_, n) => coloured(n, cols)).join('')
      for (let at = 0; at < stream.length; at += 16_384) await write(stream.slice(at, at + 16_384))
    })
    await same(out, cols, 40, SPILL)
    /* As cells a line is 12 bytes a column; as text, under a quarter of that. */
    expect(out.held.chars).toBeLessThan((out.held.lines * cols * 12) / 4)
  })
})
