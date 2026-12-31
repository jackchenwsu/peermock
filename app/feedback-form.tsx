'use client'

import { useState } from 'react'
import { ownField } from '@/lib/domain'
import { saveFeedback } from './actions'
import { useDraftForm } from './draft-form'
import { NoteField } from './note-field'

export function FeedbackForm({ member, id, outcome, note }: {member: string; id: string; outcome: string; note: string}) {
  const { draft, form, message } = useDraftForm({
    action: saveFeedback, member, id, button: 'Save feedback', done: 'Feedback saved.', stored: { outcome, note },
  })
  // Fixed from the start. When the page refreshes, useDraftForm decides whether the fields change.
  const [shown] = useState(draft ?? { outcome, note })

  return <form className="stack" {...form}>
    <input type="hidden" name="id" value={id} />
    <label>Session outcome<select name={ownField('outcome', member)} defaultValue={shown.outcome} required suppressHydrationWarning>
      <option value="" disabled>Select an outcome</option><option value="completed">Completed</option><option value="no_show">Partner didn’t show</option>
    </select></label>
    <NoteField name={ownField('note', member)}>{shown.note}</NoteField>
    {message}
    <button className="secondary">Save feedback</button>
  </form>
}
