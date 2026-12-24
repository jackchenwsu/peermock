'use client'

import { reportBooking } from './actions'
import { useDraftForm } from './draft-form'

export function ReportForm({ id }: {id: string}) {
  const { draft, form, error } = useDraftForm(reportBooking, id)

  // Open after a rejection, so a page rendered again without scripts shows the reason and the error.
  return <details className="panel section-gap" open={Boolean(draft)}><summary>Report an issue</summary>
    <form className="stack section-gap" {...form}>
      <input type="hidden" name="id" value={id} />
      <label>Reason for report (visible to admins only)<textarea name="reason" minLength={4} maxLength={600} required defaultValue={draft?.reason} /></label>
      {error}
      <button className="secondary">Submit report</button>
    </form>
  </details>
}
