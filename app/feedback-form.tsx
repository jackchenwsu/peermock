'use client'

import { useState } from 'react'
import { ownField } from '@/lib/domain'
import { saveFeedback, type FeedbackDraft } from './actions'
import { useDraftForm } from './draft-form'
import { NoteField } from './note-field'

export function FeedbackForm({ member, id, outcome, note, version }: {member: string; id: string} & FeedbackDraft) {
  const { draft, form, message, newer, use } = useDraftForm({
    action: saveFeedback, member, id, button: 'Save feedback', done: 'Feedback saved.', stored: { outcome, note, version },
  })
  // Fixed from the start. When the page refreshes, useDraftForm decides whether the fields change.
  const [shown] = useState(draft ?? { outcome, note, version })

  return <form className="stack" {...form}>
    <input type="hidden" name="id" value={id} />
    {/* Not type="hidden". React would set that back to its first value whenever the form renders again. */}
    <input name={ownField('version', member)} defaultValue={shown.version} hidden suppressHydrationWarning />
    <label>Session outcome<select name={ownField('outcome', member)} defaultValue={shown.outcome} required suppressHydrationWarning>
      <option value="" disabled>Select an outcome</option><option value="completed">Completed</option><option value="no_show">Partner didn’t show</option>
    </select></label>
    <NoteField name={ownField('note', member)}>{shown.note}</NoteField>
    {message}
    {newer && <div className="notice">
      <strong>Your saved feedback · {newer.outcome === 'completed' ? 'Completed' : 'Partner didn’t show'}</strong>
      {newer.note && <p className="preserve">{newer.note}</p>}
      <a href={`/mock/${id}`} onClick={(event) => {
        event.preventDefault()
        const form = event.currentTarget.closest('form')!
        use(newer)
        form.querySelector('textarea')!.focus()
      }}>Use saved version</a>
    </div>}
    <button className="secondary">Save feedback</button>
  </form>
}
