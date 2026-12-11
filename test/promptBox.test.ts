import { describe, expect, test } from 'bun:test'
import { headless } from '../live.ts'
import { boxText } from '../promptBox.ts'

/* What Claude Code 2.1.341 draws, measured in a scratch home (`promptBox.ts`), cut to the lines that matter. */
const RULE = '─'.repeat(100)
const drawn = async (bytes: string) => {
  const screen = await headless(100, 30)
  await new Promise<void>((done) => screen.write(bytes, done))
  return screen.input!()
}

describe('the input box on screen (#751)', () => {
  test('empty: `❯` alone between two rules', async () => {
    expect(await drawn(`✻ Done\r\n${RULE}\r\n❯ \r\n${RULE}\r\n  ⏸ manual mode on · ? for shortcuts`)).toBe('')
  })

  test('a half sentence, whoever typed it', async () => {
    expect(await drawn(`${RULE}\r\n❯ I think this looks good. Ar\r\n${RULE}\r\n  ⏸ manual mode on`)).toBe('I think this looks good. Ar')
  })

  test('several lines, indented under the first', async () => {
    expect(await drawn(`${RULE}\r\n❯ line one\r\n  line two\r\n${RULE}\r\n`)).toBe('line one\nline two')
  })

  test('a paste Claude Code folded counts as text', async () => {
    expect(await drawn(`${RULE}\r\n❯ [Pasted text #1 +11 lines]\r\n${RULE}\r\n  paste again to expand`)).toBe('[Pasted text #1 +11 lines]')
  })

  test('dim text in the box is a placeholder or a suggestion, not the person’s', async () => {
    expect(await drawn(`${RULE}\r\n❯ \x1b[2mTry "fix lint errors"\x1b[22m\r\n${RULE}\r\n`)).toBe('')
  })

  test('the box nearest the bottom is the one read; a question’s `❯` beside its choices is not a box', async () => {
    expect(await drawn(`${RULE}\r\n❯ old\r\n${RULE}\r\nlater output\r\n${RULE}\r\n❯ \r\n${RULE}\r\n`)).toBe('')
    expect(await drawn(`${RULE}\r\n Do you want to proceed?\r\n ❯ 1. Yes\r\n   2. No\r\n`)).toBeNull()
    expect(await drawn('nothing like a box here\r\n> quoted text\r\n')).toBeNull()
  })

  test('pure over rows', () => {
    const row = (text: string, dim = false) => ({ cells: [...text].map((char) => ({ char, dim })) })
    expect(boxText([row(RULE), row('❯ hello'), row(RULE)])).toBe('hello')
    expect(boxText([row(RULE), row('❯ hello', true), row(RULE)])).toBeNull()
    expect(boxText([])).toBeNull()
  })
})
