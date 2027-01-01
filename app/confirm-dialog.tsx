'use client'

import { useActionState, useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react'

// The usual system limit between the clicks of a double click.
const DOUBLE_CLICK_MS = 500

// The hidden fields to submit are the children.
export function ConfirmDialog({ action, trigger: open, danger = false, title, body, progress, keep: keepLabel, confirm, children }: {
  action: (form: FormData) => Promise<void>
  trigger: string; danger?: boolean; title: string; body: ReactNode; progress: string; keep: string; confirm: string; children: ReactNode
}) {
  const [, submit, pending] = useActionState((_: void, form: FormData) => action(form), undefined)
  const label = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const keep = useRef<HTMLButtonElement>(null)
  const remove = useRef<HTMLButtonElement>(null)
  const lastOpeningClick = useRef(0)

  useEffect(() => {
    // Disabling the focused button drops focus, so hold it in the dialog until the result arrives.
    if (pending) dialog.current?.focus()
    // An error can return to the same page with this card still on it.
    else dialog.current?.close()
  }, [pending])

  // Holding Enter would otherwise press keep and the opening button in turn.
  const ignoreHeldEnter = (event: KeyboardEvent) => { if (event.repeat && event.key === 'Enter') event.preventDefault() }
  return <>
    <button ref={trigger} type="button" className={danger ? 'danger' : 'secondary'} aria-haspopup="dialog" onKeyDown={ignoreHeldEnter} onClick={(event) => {
      lastOpeningClick.current = event.timeStamp
      dialog.current?.showModal()
      keep.current?.focus()
    }}>{open}</button>
    {/* Once submitted, the dialog stays until the server answers. Closing it would suggest that nothing changed. */}
    <dialog ref={dialog} className="panel" tabIndex={-1} aria-labelledby={`${label}-title`} aria-describedby={`${label}-body`}
      closedby={pending ? 'none' : 'closerequest'}
      onCancel={(event) => { if (pending) event.preventDefault() }}
      onClose={() => trigger.current?.focus()}
      onClickCapture={(event) => {
        // The rest of a double or triple click that opened the dialog must not press a button in it.
        // Touch may not count clicks, so check the time too. Keyboard clicks have a detail of 0.
        if (!event.detail || (event.detail === 1 && event.timeStamp - lastOpeningClick.current >= DOUBLE_CLICK_MS)) return
        event.preventDefault()
        event.stopPropagation()
        lastOpeningClick.current = event.timeStamp
      }}
      onKeyDown={(event) => {
        ignoreHeldEnter(event)
        if (event.key !== 'Tab') return
        // Otherwise Tab leaves the last button for the browser's own controls.
        event.preventDefault()
        if (!pending) (document.activeElement === keep.current ? remove : keep).current?.focus()
      }}>
      <h2 id={`${label}-title`}>{title}</h2>
      <p id={`${label}-body`}>{body}</p>
      <p className="hint preview" role="status">{pending && progress}</p>
      <form action={submit} className="actions">
        {children}
        <button ref={keep} type="button" className="secondary" disabled={pending} onClick={() => dialog.current?.close()}>{keepLabel}</button>
        <button ref={remove} className="danger" disabled={pending}>{confirm}</button>
      </form>
    </dialog>
  </>
}
