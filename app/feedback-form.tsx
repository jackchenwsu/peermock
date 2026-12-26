'use client'

import { useState } from 'react'
import { saveFeedback } from './actions'
import { useDraftForm } from './draft-form'
import { NoteField } from './note-field'

const button = 'Save feedback'

export function FeedbackForm({ id, outcome, note }: {id: string; outcome: string; note: string}) {
  const { draft, form, message } = useDraftForm(saveFeedback, id, button)
  // Fixed from the start. The page refreshes after a save, and that must not change what the member sees in the form.
  const [shown] = useState(draft ?? { outcome, note })

  return <form className="stack" {...form}>
    <input type="hidden" name="id" value={id} />
    <label>Session outcome<select name="outcome" defaultValue={shown.outcome} required suppressHydrationWarning>
      <option value="" disabled>Select an outcome</option><option value="completed">Completed</option><option value="no_show">Partner didn’t show</option>
    </select></label>
    <NoteField>{shown.note}</NoteField>
    {message}
    <button className="secondary">{button}</button>
  </form>
}
