import type { AttachmentChoices } from 'kehikot-agent-kit/page/others-here'
import type { ComponentProps } from 'react'

type Listing = ComponentProps<typeof AttachmentChoices>['listing']

export function unavailableAttachment(listing: Listing) {
  const ids = listing.attached ?? []
  return ids.length === 1 && !listing.sessions.some(row => row.id === ids[0] && !row.missing && !row.task)
}

export function resumeChoice(listing: Listing) {
  const ids = listing.attached ?? []
  if (ids.length > 1) return { why: 'To resume, keep one available conversation in Manage conversations.' }
  const id = ids[0]
  if (!id || unavailableAttachment(listing)) return { why: 'Cannot resume a task or missing history. Check Manage conversations.' }
  return { id }
}

export function ResumeAttachment({ listing, resume }: { listing: Listing; resume(id: string): void }) {
  const { id, why } = resumeChoice(listing)
  if (!id) return <p role="status">{why}</p>
  const row = listing.sessions.find(one => one.id === id)
  return <button type="button" className="border p-2" onClick={() => resume(id)}>Resume {row?.label || id} · {id}</button>
}
