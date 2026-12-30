import { AttachmentChoices, DetachRows } from 'kehikot-agent-kit/page/others-here'
import type { ComponentProps } from 'react'
import { Button } from '../components/ui/button.tsx'

type Listing = ComponentProps<typeof AttachmentChoices>['listing']

export function unavailableAttachment(listing: Listing) {
  const ids = listing.attached ?? []
  return ids.length === 1 && !listing.sessions.some(row => row.id === ids[0] && !row.missing && !row.task)
}

/** The host may draw both bars. Keep recovery in the page itself even then. */
export function AttachmentRecovery({ listing, keep, resume, ...actions }: {
  listing: Listing
  keep: (id: string) => void
  resume: (id: string) => void
} & Pick<ComponentProps<typeof DetachRows>, 'detach' | 'requestDetach' | 'recovery'>) {
  const ids = listing.attached ?? []
  const id = ids[0]
  if (!id) return null
  if (ids.length === 1 && !unavailableAttachment(listing)) {
    const row = listing.sessions.find(one => one.id === id)
    return <button type="button" className="border p-2" onClick={() => resume(id)}>Open {row?.label || id}</button>
  }
  return (
    <section className="min-h-0 overflow-auto">
      <AttachmentChoices listing={listing} keep={keep} requestKeep={keep} />
      <DetachRows listing={listing} Button={Button} {...actions} />
    </section>
  )
}
