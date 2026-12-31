'use client'

import { useRef } from 'react'
import { ownField } from '@/lib/domain'
import { reportBooking } from './actions'
import { useDraftForm } from './draft-form'

export function ReportForm({ member, session, id }: {member: string; session: string; id: string}) {
  const section = useRef<HTMLDetailsElement>(null)
  const reason = useRef<HTMLTextAreaElement>(null)
  const { draft, form, message } = useDraftForm({
    action: reportBooking, member, session, id, button: 'Submit report', done: 'Report submitted.',
    onAnswer(saved) {
      // The member may have closed the section while sending, and must see what is not saved.
      section.current!.open = !saved
      if (saved) reason.current!.value = ''
    },
  })

  // Open after a rejection, so a page rendered again without scripts shows the reason and the error.
  // Also open when the member comes back to a report that is still being sent.
  return <details ref={section} className="panel section-gap" open={Boolean(draft)}><summary>Report an issue</summary>
    <form className="stack section-gap" {...form}>
      <input type="hidden" name="id" value={id} />
      <label>Reason for report (visible to admins only)<textarea ref={reason} name={ownField('reason', member)} minLength={4} maxLength={600} required defaultValue={draft?.reason} suppressHydrationWarning /></label>
      {message}
      <button className="secondary">Submit report</button>
    </form>
  </details>
}
