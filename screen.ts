/**
 * The second emulator behind a run, kept small (`Screen` in live.ts).
 *
 * A returning viewer is given the screen and the last `kept` lines that scrolled past it. An
 * emulator holds every one of those lines as cells — twelve bytes a column — so 5000 lines of a
 * 120-column session are 11 MB of heap, held for as long as the session runs, by every session
 * this module has open. Lines that scrolled past do not change again, so most of them are held
 * here as the text the serializer would have written for them, which is a tenth of that.
 *
 * The emulator keeps `hot` lines of scrollback. Once more than `spillAt` lines that are not held
 * as text have scrolled past, all but the newest `margin` of them are written out as text and a
 * marker is moved to the first line that is not (`margin` covers a screen that grows taller and
 * pulls lines back down from the scrollback). What is given back is that text and then the
 * emulator from the marker on, so the lines held twice are never given twice. Clearing the
 * scrollback (`ESC [ 3 J`) or resetting the terminal (`ESC c`) forgets the text too.
 */

/** The parts of an `@xterm/headless` terminal this reads. */
interface Marker {
  readonly line: number
  readonly isDisposed: boolean
  dispose(): void
}

interface Terminalish {
  readonly rows: number
  readonly buffer: { readonly active: { readonly type: string; readonly length: number; readonly baseY: number; readonly cursorY: number }; readonly normal: { readonly length: number; getLine(y: number): { readonly isWrapped: boolean } | undefined } }
  readonly parser: {
    registerCsiHandler(id: { final: string }, callback: (params: (number | number[])[]) => boolean): { dispose(): void }
    registerEscHandler(id: { final: string }, callback: () => boolean): { dispose(): void }
  }
  write(data: string, done?: () => void): void
  resize(cols: number, rows: number): void
  registerMarker(offset?: number): Marker | undefined
  dispose(): void
}

interface Serializer {
  serialize(options?: { scrollback?: number; range?: { start: number; end: number }; excludeModes?: boolean; excludeAltBuffer?: boolean }): string
}

export interface Spilling {
  write(data: string, done?: () => void): void
  resize(cols: number, rows: number): void
  serialize(): string
  dispose(): void
  /** How many lines are held as text, and how many bytes that text is: for tests and measuring. */
  held(): { lines: number; chars: number }
}

export interface SpillSizes {
  /** How many lines that scrolled past a returning viewer is given back. */
  kept: number
  /** How many of them the emulator holds as cells. */
  hot: number
  /** Written out as text once this many lines not yet held as text have scrolled past... */
  spillAt: number
  /** ...all but this many. At least the tallest screen a viewer can ask for. */
  margin: number
}

/** The sizes a run's screen is made with: 5000 lines back, at most 1000 of them as cells, written out 100 at a time. */
export const SPILL: SpillSizes = { kept: 5000, hot: 1000, spillAt: 350, margin: 250 }

/** Resets colours and styles, so a batch of text starts from what its serializer assumed. */
const PLAIN = '\x1b[0m'

/** Wraps a terminal made with `scrollback: sizes.hot`, and its serializer. */
export function spilling(terminal: Terminalish, serializer: Serializer, sizes: SpillSizes = SPILL): Spilling {
  /* The text of lines no longer held as cells (or about to stop being), oldest first, each batch ending at a line's
     end. As UTF-8 bytes: the serializer builds its string a cell at a time, and a string built that way is held as
     every piece it was built from — more than the cells it describes (measured: 16 MB a session against 10). */
  const batches: { text: Uint8Array; lines: number }[] = []
  let heldLines = 0
  let heldChars = 0
  /* The first line of the normal buffer that is not held as text. Absent: the top of the buffer. */
  let mark: Marker | null = null

  const forget = (): void => {
    batches.length = 0
    heldLines = 0
    heldChars = 0
    mark?.dispose()
    mark = null
  }
  const hooks = [
    /* Erase the scrollback: what was held as text was scrollback too. */
    terminal.parser.registerCsiHandler({ final: 'J' }, (params) => {
      if (params[0] === 3) forget()
      return false
    }),
    /* A full reset. */
    terminal.parser.registerEscHandler({ final: 'c' }, () => {
      forget()
      return false
    }),
  ]

  /** The first line not held as text. A marker the emulator dropped (its line was trimmed) means everything above it is gone from the emulator, held or not. */
  const firstUnheld = (): number => {
    if (!mark) return 0
    if (mark.isDisposed) {
      mark = null
      return 0
    }
    return mark.line
  }

  const spill = (): void => {
    const buffer = terminal.buffer.active
    /* Only the normal buffer scrolls into the scrollback; a marker made now would land in the other one. */
    if (buffer.type !== 'normal') return
    const scrolled = buffer.baseY
    const from = firstUnheld()
    if (scrolled - from <= sizes.spillAt) return
    /* Never between a line and the rest of it that wrapped: the text ends each batch with a line break. */
    let to = scrolled - sizes.margin
    while (to > from && terminal.buffer.normal.getLine(to)?.isWrapped) to -= 1
    if (to <= from) return
    const text = serializer.serialize({ range: { start: from, end: to - 1 }, excludeModes: true, excludeAltBuffer: true })
    const bytes = Buffer.from(text + PLAIN + '\r\n', 'utf8')
    batches.push({ text: bytes, lines: to - from })
    heldLines += to - from
    heldChars += bytes.length
    mark?.dispose()
    mark = terminal.registerMarker(to - (buffer.baseY + buffer.cursorY)) ?? null
    /* What is held, and what the emulator holds after it, is never fewer than `kept` lines: whole batches go, the
       oldest first, while what stays is still that many. So it is at most one batch (`spillAt - margin`) more. */
    while (batches.length && heldLines - batches[0]!.lines + (scrolled - to) >= sizes.kept) {
      const gone = batches.shift()!
      heldLines -= gone.lines
      heldChars -= gone.text.length
    }
  }

  return {
    write: (data, done) =>
      terminal.write(data, () => {
        spill()
        done?.()
      }),
    resize: (cols, rows) => terminal.resize(cols, rows),
    serialize: () => {
      const from = firstUnheld()
      const scrolled = terminal.buffer.normal.length - terminal.rows
      const own = serializer.serialize({ scrollback: Math.max(0, scrolled - from) })
      return batches.length ? Buffer.concat(batches.map((one) => one.text)).toString('utf8') + own : own
    },
    dispose: () => {
      for (const hook of hooks) hook.dispose()
      forget()
      terminal.dispose()
    },
    held: () => ({ lines: heldLines, chars: heldChars }),
  }
}
