'use client'

import { startTransition, useActionState, useEffect, useRef, type FormEvent } from 'react'
import { saveFeedback } from './actions'
import { NoteField } from './note-field'

export function FeedbackForm({ id, outcome, note }: {id: string; outcome: string; note: string}) {
  const path = `/mock/${id}`
  // Without JavaScript the form posts to this path, and the page comes back with the rejected draft in it.
  const [rejected, save, saving] = useActionState(saveFeedback, null, path)
  const value = (name: string, saved: string) => String(rejected?.draft.get(name) ?? saved)

  const alert = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    if (!rejected) return
    // The address may still say that an earlier save worked.
    window.history.replaceState(null, '', path)
    alert.current?.scrollIntoView({ block: 'nearest' })
  }, [rejected, path])

  // React resets a form after its action. Starting the action here leaves the fields exactly as typed.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    startTransition(() => save(form))
  }

  return <form className="stack" action={save} onSubmit={submit}>
    <input type="hidden" name="id" value={id} />
    <label>Session outcome<select name="outcome" defaultValue={value('outcome', outcome)} required>
      <option value="" disabled>Select an outcome</option><option value="completed">Completed</option><option value="no_show">Partner didn’t show</option>
    </select></label>
    <NoteField saved={value('note', note)} />
    {/* Hidden while saving, so a repeated error is announced again. Browsers apply autoFocus only when the page loads with the error. */}
    {rejected && !saving && <p ref={alert} className="notice error" role="alert" tabIndex={-1} autoFocus>{rejected.error}</p>}
    <button className="secondary">Save feedback</button>
  </form>
}
