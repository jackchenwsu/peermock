'use client'

import { saveFeedback } from './actions'
import { useDraftForm } from './draft-form'
import { NoteField } from './note-field'

export function FeedbackForm({ id, outcome, note }: {id: string; outcome: string; note: string}) {
  const { draft, form, error } = useDraftForm(saveFeedback, id)
  const shown = draft ?? { outcome, note }

  return <form className="stack" {...form}>
    <input type="hidden" name="id" value={id} />
    <label>Session outcome<select name="outcome" defaultValue={shown.outcome} required suppressHydrationWarning>
      <option value="" disabled>Select an outcome</option><option value="completed">Completed</option><option value="no_show">Partner didn’t show</option>
    </select></label>
    <NoteField>{shown.note}</NoteField>
    {error}
    <button className="secondary">Save feedback</button>
  </form>
}
