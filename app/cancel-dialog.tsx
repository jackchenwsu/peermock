'use client'

import { useActionState, useEffect, useId, useRef, type KeyboardEvent } from 'react'
import { LocalTime } from './local-time'

// The usual system limit between the clicks of a double click.
const DOUBLE_CLICK_MS = 500

type Props = {
  action: (form: FormData) => Promise<void>
  id: string; kind: string; iso: string
} & (
  | { admin?: false; booking: string | null; hosting: boolean; partner: string | null }
  | { admin: true; host: string }
)

export function CancelDialog(props: Props) {
  const { action, id, kind, iso } = props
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

  const removing = props.admin || props.hosting
  const confirm = removing ? 'Remove session' : 'Cancel booking'
  // Holding Enter would otherwise press keep and the opening button in turn.
  const ignoreHeldEnter = (event: KeyboardEvent) => { if (event.repeat && event.key === 'Enter') event.preventDefault() }
  const time = <LocalTime iso={iso} />
  return <>
    <button ref={trigger} type="button" className="secondary" aria-haspopup="dialog" onKeyDown={ignoreHeldEnter} onClick={(event) => {
      lastOpeningClick.current = event.timeStamp
      dialog.current?.showModal()
      keep.current?.focus()
    }}>{confirm}</button>
    {/* Once submitted, the dialog stays until the server answers. Closing it would suggest the session was kept. */}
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
      <h2 id={`${label}-title`}>{removing ? 'Remove this session?' : 'Cancel your booking?'}</h2>
      <p id={`${label}-body`}>{props.admin
        // The admin page doesn't load bookings, so this has to be true with or without one.
        ? <>{props.host}’s {kind} session on {time} will be removed. If someone has booked it, their booking will also be canceled, and we’ll email both them and the host.</>
        : !props.hosting ? <>Your booking for {props.partner}’s {kind} session on {time} will be canceled, and we’ll email you both. The session will also close, so nobody can book it again.</>
        : props.booking ? <>Your {kind} session on {time} will be removed. {props.partner}’s booking will also be canceled, and we’ll email you both.</>
        : <>Your {kind} session on {time} will be removed, and members will no longer be able to book it.</>}</p>
      <p className="hint preview" role="status">{pending && (removing ? 'Removing session…' : 'Canceling booking…')}</p>
      <form action={submit} className="actions">
        <input type="hidden" name="id" value={id} />
        {props.admin ? <input type="hidden" name="admin" value="true" />
          : <input type="hidden" name="booking" value={props.booking ?? ''} />}
        <button ref={keep} type="button" className="secondary" disabled={pending} onClick={() => dialog.current?.close()}>
          {removing ? 'Keep session' : 'Keep booking'}
        </button>
        <button ref={remove} className="danger" disabled={pending}>{confirm}</button>
      </form>
    </dialog>
  </>
}
