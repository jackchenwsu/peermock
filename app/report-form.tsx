'use client'

import { useLayoutEffect, useRef } from 'react'
import { reportBooking } from './actions'
import { useDraftForm } from './draft-form'

export function ReportForm({ id }: {id: string}) {
  const { draft, form, error } = useDraftForm(reportBooking, id)
  const section = useRef<HTMLDetailsElement>(null)

  // Each rejection brings a new draft. The member may have closed the section while sending,
  // and `open` below doesn't change on a second rejection. Runs before the error scrolls into view.
  useLayoutEffect(() => { if (draft && section.current) section.current.open = true }, [draft])

  // Open after a rejection, so a page rendered again without scripts shows the reason and the error.
  return <details ref={section} className="panel section-gap" open={Boolean(draft)}><summary>Report an issue</summary>
    <form className="stack section-gap" {...form}>
      <input type="hidden" name="id" value={id} />
      <label>Reason for report (visible to admins only)<textarea name="reason" minLength={4} maxLength={600} required defaultValue={draft?.reason} suppressHydrationWarning /></label>
      {error}
      <button className="secondary">Submit report</button>
    </form>
  </details>
}
