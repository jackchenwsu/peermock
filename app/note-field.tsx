'use client'

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'

const limit = 1200

// The note comes in as children which React leaves out when it describes a component in a warning.
export function NoteField({ name, children: saved }: {name: string; children: string}) {
  const id = useId()
  const guidance = useId()
  const counter = useId()
  const field = useRef<HTMLTextAreaElement>(null)
  // Text can be in the field before React starts, typed early or put back by the browser. React then resets it to the saved text.
  const [early] = useState(() => ({
    text: typeof document === 'undefined' ? undefined : (document.getElementById(id) as HTMLTextAreaElement | null)?.value,
  }))
  // Empty until the browser can keep it current, so a page without JavaScript never shows a stale count.
  const [left, setLeft] = useState<number>()
  // The field's own value has line breaks as one character and counts in the units maxLength does.
  const count = () => { if (field.current) setLeft(Math.max(0, limit - field.current.value.length)) }

  useLayoutEffect(() => {
    if (early.text !== undefined) field.current!.value = early.text
    early.text = undefined
  }, [early])

  useEffect(() => {
    count()
    const form = field.current?.form
    // The event comes before the field changes.
    const recount = () => { setTimeout(count) }
    form?.addEventListener('reset', recount)
    return () => form?.removeEventListener('reset', recount)
  }, [saved])

  return <div>
    <label htmlFor={id}>Private feedback for your partner (optional)</label>
    {/* Outside the label, so it describes the field without becoming part of its name. */}
    <p id={guidance} className="hint guidance">Optional: name one thing that went well, give a specific example, and suggest one next step.</p>
    <textarea ref={field} id={id} name={name} maxLength={limit} defaultValue={saved} aria-describedby={`${guidance} ${counter}`} onInput={count} suppressHydrationWarning />
    <p id={counter} className="hint count">{left !== undefined && `${left.toLocaleString('en-US')} ${left === 1 ? 'character' : 'characters'} left`}</p>
  </div>
}
