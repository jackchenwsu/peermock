'use client'

import { useState, type MouseEvent } from 'react'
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
    {/* The stored version these fields started from. A browser that restores typed text later also restores this choice.
        If the page has another version by then, only the empty one is left, and the server asks before it replaces anything.
        The empty one is always chosen, because Safari doesn't remember a list with nothing chosen and would take the page's version next time. */}
    <select name={ownField('version', member)} defaultValue={['', shown.version]} multiple hidden suppressHydrationWarning><option value="" /><option value={shown.version} /></select>
    <label>Session outcome<select name={ownField('outcome', member)} defaultValue={shown.outcome} required suppressHydrationWarning>
      <option value="" disabled>Select an outcome</option><option value="completed">Completed</option><option value="no_show">Partner didn’t show</option>
    </select></label>
    <NoteField name={ownField('note', member)}>{shown.note}</NoteField>
    {message}
    {newer && <SavedFeedback {...newer as FeedbackDraft} id={id} title="Your saved feedback" onUse={(event) => {
      event.preventDefault()
      const form = event.currentTarget.closest('form')!
      use(newer)
      form.querySelector('textarea')!.focus()
    }} />}
    {/* Without JavaScript the page can't compare, and the browser may have put older text back. */}
    {outcome && !newer && <noscript><SavedFeedback id={id} outcome={outcome} note={note} title="Your saved feedback when this page loaded" /></noscript>}
    <button className="secondary">Save feedback</button>
  </form>
}

function SavedFeedback({ id, outcome, note, title, onUse }: {id: string; outcome: string; note: string; title: string; onUse?: (event: MouseEvent<HTMLAnchorElement>) => void}) {
  return <div className="notice">
    <strong>{title} · {outcome === 'completed' ? 'Completed' : 'Partner didn’t show'}</strong>
    {note && <p className="preserve">{note}</p>}
    <a href={`/mock/${id}`} onClick={onUse}>Use saved version</a>
  </div>
}
