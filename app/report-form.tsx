'use client'

import { useRef } from 'react'
import { reportBooking } from './actions'
import { useDraftForm } from './draft-form'

const button = 'Submit report'

export function ReportForm({ id }: {id: string}) {
  const section = useRef<HTMLDetailsElement>(null)
  const reason = useRef<HTMLTextAreaElement>(null)
  const { draft, form, message } = useDraftForm(reportBooking, id, button, (saved) => {
    // The member may have closed the section while sending, and must see what is not saved.
    section.current!.open = !saved
    if (saved) reason.current!.value = ''
  })

  // Open after a rejection, so a page rendered again without scripts shows the reason and the error.
  return <details ref={section} className="panel section-gap" open={Boolean(draft)}><summary>Report an issue</summary>
    <form className="stack section-gap" {...form}>
      <input type="hidden" name="id" value={id} />
      <label>Reason for report (visible to admins only)<textarea ref={reason} name="reason" minLength={4} maxLength={600} required defaultValue={draft?.reason} suppressHydrationWarning /></label>
      {message}
      <button className="secondary">{button}</button>
    </form>
  </details>
}
