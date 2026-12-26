'use client'

import { useActionState, useEffect, useRef, useState, type FormEvent } from 'react'
import type { Rejected } from './actions'
import { showSubmitted } from './page-notice'

const unconfirmed = 'We couldn’t confirm that this was saved. What you wrote is still here. Check your connection and try again.'

// Every field, so a changed outcome counts as much as changed text.
const content = (form: FormData) => JSON.stringify([...form])

type Answer = { error: string } | { saved: string }

// For a form on a session page. Whatever the server answers, the form keeps what the member typed after sending it,
// and nothing outside the form is rebuilt, so unsaved text in the other form stays too.
// Its fields set suppressHydrationWarning, because browser extensions change them before React starts.
// That covers only a field's own attributes, not the elements around it.
export function useDraftForm<Draft>(
  action: (previous: Rejected<Draft> | null, form: FormData) => Promise<Rejected<Draft> | null>,
  id: string,
  button: string,
  // Runs with true once everything in the form is saved, and with false when something in it is not.
  onAnswer?: (saved: boolean) => void,
) {
  const path = `/mock/${id}`
  // Only for a form posted without JavaScript. It posts to this path, and the page comes back with the rejected draft in it.
  const [rejected, post] = useActionState(action, null, path)
  const [answer, setAnswer] = useState<Answer | null>(rejected && { error: rejected.error })
  const [changed, setChanged] = useState(false)
  const element = useRef<HTMLFormElement>(null)
  const notice = useRef<HTMLParagraphElement>(null)
  const sending = useRef<{ sent: string; done: Promise<void> }>(null)

  useEffect(() => {
    if (rejected) window.history.replaceState(null, '', path)
  }, [rejected, path])

  useEffect(() => { notice.current?.scrollIntoView({ block: 'nearest' }) }, [answer])

  // Calling the action here, not through the form, leaves the fields exactly as typed.
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const sent = content(form)
    // A double click sends once. A newer version waits its turn, so an older one can never replace it.
    if (sending.current?.sent === sent) return
    const earlier = sending.current?.done
    // Hidden while sending, so a repeated message is announced again.
    setAnswer(null)
    showSubmitted(false)
    // The address may still say that something earlier worked.
    if (window.location.search) window.history.replaceState(null, '', path)

    const run = async () => {
      await earlier
      // Null means saved. No answer at all, such as a lost connection, must not cost the member their text.
      const result = await action(null, form).catch(() => undefined)
      // Skip an answer that a newer version has overtaken, or that arrives after the member left the page.
      if (sending.current !== turn) return
      sending.current = null
      if (!element.current) return
      const differs = content(new FormData(element.current)) !== sent
      setChanged(differs)
      onAnswer?.(result === null && !differs)
      if (result !== null) return setAnswer({ error: result?.error ?? unconfirmed })
      if (differs) return setAnswer({ saved: sent })
      showSubmitted(true)
      // The browser would scroll back to a field with the cursor in it, and hide the message at the top.
      const focused = document.activeElement as HTMLInputElement | null
      if (focused?.form === element.current) focused.blur()
      window.scrollTo(0, 0)
    }
    const turn = { sent, done: Promise.resolve() }
    sending.current = turn
    turn.done = run()
  }

  // Going back to the saved version leaves nothing unsaved.
  function onInput(event: FormEvent<HTMLFormElement>) {
    if (answer && 'saved' in answer) setChanged(content(new FormData(event.currentTarget)) !== answer.saved)
  }

  return {
    draft: rejected?.draft,
    form: { ref: element, action: post, onSubmit, onInput },
    // Browsers apply autoFocus only when the page loads with the error.
    message: answer && ('error' in answer
      ? <p ref={notice} className="notice error" role="alert" tabIndex={-1} autoFocus>{answer.error}</p>
      : changed && <p ref={notice} className="notice" role="alert">Your earlier version was saved. Your newer changes are not saved yet. Press “{button}” again to save them.</p>),
  }
}
