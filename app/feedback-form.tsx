'use client'

import { useState } from 'react'
import { ownField } from '@/lib/domain'
import { saveFeedback, type FeedbackDraft } from './actions'
import { useDraftForm } from './draft-form'
import { NoteField } from './note-field'

export function FeedbackForm({ member, session, id, outcome, note, version }: {member: string; session: string; id: string} & FeedbackDraft) {
  const { draft, form, message, newer, use } = useDraftForm({
    action: saveFeedback, member, session, id, button: 'Save feedback', done: 'Feedback saved.', stored: { outcome, note, version },
  })
  // Fixed from the start. When the page refreshes, useDraftForm decides whether the fields change.
  const [shown] = useState(draft ?? { outcome, note, version })

  return <form className="stack" {...form}>
    <input type="hidden" name="id" value={id} />
    {/* The stored version these fields started from. A browser that restores typed text later also restores this choice.
        If the page has another version by then, only the empty one is left, and the server asks before it replaces anything. */}
    <select name={ownField('version', member)} defaultValue={shown.version} hidden suppressHydrationWarning><option value="" /><option value={shown.version} /></select>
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
