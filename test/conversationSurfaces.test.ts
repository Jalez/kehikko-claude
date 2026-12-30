import { expect, test } from 'bun:test'
import { headerItemsSchema, footerItemsSchema } from 'kehikot-module-protocol'
import { conversationSurfaces, FOOT } from '../src/view/footer.ts'

const idle = { ended: null, doors: null, moved: null, installFailed: null }
const line = { context: null, limits: null, now: 0, ready: null, said: null }

test('a live terminal keeps guarded actions in the header and routine status out of the footer', () => {
  const { controls, footer } = conversationSurfaces({ ...idle,
    line, session: { label: 'Claude', state: null, how: null },
  }, true)
  expect(headerItemsSchema.parse(controls).map(item => item.id)).toEqual([FOOT.COMPACT, FOOT.CLEAR])
  expect(controls.find(item => item.id === FOOT.CLEAR)?.confirm).toBe(true)
  expect(footer).toEqual([])
  const busy = conversationSurfaces({ ...idle, line: { ...line, ready: 'Working' } }, false)
  expect(busy.controls.every(item => item.disabled?.includes('Working'))).toBe(true)
  expect(busy.footer).toBeNull()
})

test('command feedback and recovery remain available', () => {
  const feedback = conversationSurfaces({ ...idle, line: { ...line, said: 'Compact sent' } }, true)
  expect(footerItemsSchema.parse(feedback.footer)).toContainEqual(expect.objectContaining({ text: 'Compact sent' }))
  const ended = conversationSurfaces({ ...idle, line: null, ended: { why: 'Exited' } }, true)
  expect(ended.controls).toEqual([])
  expect(ended.footer?.some(item => item.kind === 'run' && item.label === 'Resume')).toBe(true)
})

test('Copy stays on the host click when the host can carry it', () => {
  const { controls } = conversationSurfaces({ ...idle, line: null, unconnected: { copy: true, copied: null } }, false)
  expect(headerItemsSchema.parse(controls).map(item => item.id)).toEqual([FOOT.COPY_HERE])
  expect(controls[0]?.copy?.plain).toBeTruthy()
})

test('Manage conversations keeps recovery and session controls without repeating Inbox questions', async () => {
  const page = await Bun.file(new URL('../src/app.tsx', import.meta.url)).text()
  const menu = page.match(/<section aria-label="Manage conversations"[\s\S]*?<\/section>/)?.[0] ?? ''
  for (const control of ['DetachRows', 'NoConversationBar', 'AttachmentChoices', 'OthersHere', 'ContextLine']) {
    expect(menu).toContain(`<${control}`)
  }
  expect(menu).not.toMatch(/Pending decisions|decisions\.map|\.question\b/)
})

test('only explicit management opens lists, including after refusal or reconnect', async () => {
  const page = await Bun.file(new URL('../src/app.tsx', import.meta.url)).text()
  expect(page.match(/menu\.toggle\(\)/g)).toHaveLength(1)
  expect(page).toMatch(/item === menu.item.id\) \{[^}]*menu\.toggle\(\)/)
  const chat = page.replace(/\{menu.open && \(\s*<section aria-label="Manage conversations"[\s\S]*?<\/section>/, '')
  expect(chat).not.toMatch(/<(AttachmentRecovery|ResumeAttachment|AttachmentChoices|DetachRows|OthersHere|ElsewhereQuestion)\b/)
  expect(chat).toContain('open(resumeTarget.id)')
})
