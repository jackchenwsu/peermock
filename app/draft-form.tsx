'use client'

import { startTransition, useActionState, useEffect, useRef, type FormEvent } from 'react'
import type { Rejected } from './actions'

// For a form on a session page that keeps what the member typed when the server rejects it.
// Its fields set suppressHydrationWarning, because browser extensions change them before React starts.
// That covers only a field's own attributes, not the elements around it.
export function useDraftForm<Draft>(
  action: (previous: Rejected<Draft> | null, form: FormData) => Promise<Rejected<Draft> | null>, id: string,
) {
  const path = `/mock/${id}`
  // Without JavaScript the form posts to this path, and the page comes back with the rejected draft in it.
  const [rejected, send, sending] = useActionState(action, null, path)
  const alert = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    if (!rejected) return
    // The address may still say that an earlier submission worked.
    window.history.replaceState(null, '', path)
    alert.current?.scrollIntoView({ block: 'nearest' })
  }, [rejected, path])

  // React resets a form after its action. Starting the action here leaves the fields exactly as typed.
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    startTransition(() => send(form))
  }

  return {
    draft: rejected?.draft,
    form: { action: send, onSubmit },
    // Hidden while sending, so a repeated error is announced again. Browsers apply autoFocus only when the page loads with the error.
    error: rejected && !sending && <p ref={alert} className="notice error" role="alert" tabIndex={-1} autoFocus>{rejected.error}</p>,
  }
}
