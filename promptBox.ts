/**
 * What Claude Code's input box holds, read off the screen (Jalez/kehikko#751).
 *
 * ## Why the screen, and not only the keys
 *
 * Kehikot types a message into a session only when nothing the person typed is waiting at its prompt
 * (protocol 2.48.0, `typing`). That used to be decided from the keys alone: what reached the program
 * through THIS module's terminal, counted (`promptAfter`). A conversation runs as one of Claude Code's
 * background sessions, and the terminal here is only `attach`ed to it: its input box is the session's,
 * and what is in it does not have to have come through this terminal — a draft kept from before this
 * view attached (the module restarted, the page was reloaded), the same session attached somewhere else,
 * a line Claude Code put back itself. The count said nothing was there, a sub-space note was pasted and
 * submitted, and the person's half-typed message went with it, cut off mid-word (#751).
 *
 * Whatever put the text there, the box shows it, on the screen this module keeps of the session anyway.
 * So the box is read as well, and anything in it is the person's.
 *
 * ## What the box looks like (measured on Claude Code 2.1.341)
 *
 * A rule of `─` across the terminal, a line that starts with `❯` in the first column, then the text;
 * further lines of it indented two spaces; then another rule:
 *
 *     ────────────────────────
 *     ❯ I think this looks good. Ar
 *     ────────────────────────
 *
 * Empty, it is `❯` alone. A paste shows as `[Pasted text #1 +11 lines]`, which counts: something is
 * there. Dim cells (a placeholder, a suggestion Claude Code offers) are not the person's and are left
 * out. A question on screen draws `❯` indented, beside its choices, never right under a rule, so it is
 * not read as the box. `>` (older versions) and `!` (a shell line) are taken in the same place.
 *
 * Read only to hold typing back, never to allow it: no box found is `null`, and the count of keys
 * decides alone, as before.
 */

/** One row of the screen: its characters, one per cell, and which of them are dim. */
export interface ScreenRow {
  cells: readonly { char: string; dim: boolean }[]
}

const RULE = /^─{8,}\s*$/
const MARKS = new Set(['❯', '>', '!'])

const textOf = (row: ScreenRow): string => row.cells.map((cell) => cell.char).join('')

/** The person's characters of a row from `from` on: dim ones as spaces. */
const personOf = (row: ScreenRow, from: number): string =>
  row.cells
    .slice(from)
    .map((cell) => (cell.dim ? ' ' : cell.char))
    .join('')

/**
 * The text in the input box nearest the bottom of the screen, trimmed (`''`: empty), or null when no box
 * is on screen. Pure.
 */
export function boxText(rows: readonly ScreenRow[]): string | null {
  for (let at = rows.length - 1; at > 0; at--) {
    const first = rows[at]!
    const mark = first.cells[0]?.char ?? ''
    if (!MARKS.has(mark) || first.cells[0]!.dim || !RULE.test(textOf(rows[at - 1]!).trim())) continue
    const lines = [personOf(first, 1)]
    for (let next = at + 1; next < rows.length && !RULE.test(textOf(rows[next]!).trim()); next++) lines.push(personOf(rows[next]!, 0))
    return lines
      .map((line) => line.trim())
      .filter(Boolean)
      .join('\n')
  }
  return null
}

/** The least of an `@xterm/headless` terminal that `boxOnScreen` reads. */
export interface BufferedTerminal {
  rows: number
  cols: number
  buffer: {
    active: {
      baseY: number
      getLine(y: number): { getCell(x: number): { getChars(): string; isDim(): number } | undefined } | undefined
    }
  }
}

/** The rows on screen now (not the scrollback) of an `@xterm/headless` terminal, as `boxText` reads them. */
export function rowsOf(terminal: BufferedTerminal): ScreenRow[] {
  const buffer = terminal.buffer.active
  const rows: ScreenRow[] = []
  for (let y = buffer.baseY; y < buffer.baseY + terminal.rows; y++) {
    const line = buffer.getLine(y)
    const cells: { char: string; dim: boolean }[] = []
    for (let x = 0; line && x < terminal.cols; x++) {
      const cell = line.getCell(x)
      if (!cell) break
      const char = cell.getChars()
      /* The second half of a wide character is an empty cell: nothing of its own. */
      if (char === '' && x > 0 && cells.length) continue
      cells.push({ char: char || ' ', dim: cell.isDim() !== 0 })
    }
    rows.push({ cells })
  }
  return rows
}

/** What Claude Code's input box holds on this terminal's screen now (`boxText`). */
export const boxOnScreen = (terminal: BufferedTerminal): string | null => boxText(rowsOf(terminal))
