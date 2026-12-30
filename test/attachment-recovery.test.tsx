import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { AttachmentChoices, DetachRows } from 'kehikot-agent-kit/page/others-here'
import { Button } from '../src/components/ui/button.tsx'
import { ResumeAttachment, resumeChoice } from '../src/view/attachment-recovery.tsx'
import { openStep } from 'kehikot-agent-kit/page/open-step'
import { afterDetach } from 'kehikot-agent-kit/page/sessions-core'

const row = { id: 'a', label: 'Alpha', lastActive: null }
const program = { found: true, lacks: false }
const unexpected = (): never => { throw new Error('Rendering must never change ownership or open a session') }
function draw(attached: string[], sessions: (typeof row & { missing?: boolean })[]) {
  const listing = { attached, sessions }
  return renderToStaticMarkup(<>
    <ResumeAttachment listing={listing} resume={unexpected} />
    <AttachmentChoices listing={listing} keep={unexpected} />
    <DetachRows listing={listing} Button={Button} detach={unexpected} requestDetach={unexpected} />
  </>)
}

test('ambiguous ownership leaves a visible confirmation choice without automatic restore', () => {
  const sessions = [row, { ...row, id: 'b', label: 'Beta' }]
  const attached = ['a', 'b']
  expect(openStep({ program, sessions, attached }, 'a').do).toBe('unavailable')
  const page = draw(attached, sessions)
  expect(page).toContain('Choose one conversation')
  expect(page.match(/Keep attached/g)).toHaveLength(2)
  expect(page).toContain('All histories will be kept')
})

test('missing local transcript offers detach and never opens a replacement', () => {
  for (const sessions of [[], [{ ...row, missing: true }]]) {
    const page = draw(['a'], sessions)
    expect(page).toContain('unavailable here')
    expect(page).toContain('data-detach')
    expect(page).not.toContain('Resume Alpha')
  }
})

test('after detach the remaining conversation waits for a deliberate open', () => {
  const step = openStep({ program, sessions: [row], attached: ['a'] })
  expect(afterDetach(step, true)).toBeNull()
  expect(draw(['a'], [row])).toContain('Resume Alpha')
})

test('three identical names require an explicit available owner before Resume', () => {
  const sessions = [{ ...row, task: true }, { ...row, id: 'b' }, { ...row, id: 'c' }]
  const attached = ['a', 'b', 'c']
  const controls = draw(attached, sessions)
  expect(controls.match(/data-detach=/g)).toHaveLength(3)
  expect(controls.match(/Keep attached/g)).toHaveLength(2)
  expect(resumeChoice({ attached, sessions }).why).toContain('keep one')
  expect(resumeChoice({ attached: ['a'], sessions }).id).toBeUndefined()
  expect(resumeChoice({ attached: ['c'], sessions }).id).toBe('c')
})
