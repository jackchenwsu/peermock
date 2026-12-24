'use client'

import { useEffect, useId, useRef, useState } from 'react'

const limit = 1200

// The note comes in as children which React leaves out when it describes a component in a warning.
export function NoteField({ children: saved }: {children: string}) {
  const hint = useId()
  const field = useRef<HTMLTextAreaElement>(null)
  // Empty until the browser can keep it current, so a page without JavaScript never shows a stale count.
  const [left, setLeft] = useState<number>()
  // The field's own value has line breaks as one character and counts in the units maxLength does.
  const count = () => { if (field.current) setLeft(Math.max(0, limit - field.current.value.length)) }

  useEffect(() => {
    count()
    const form = field.current?.form
    // The event comes before the field changes.
    const recount = () => { setTimeout(count) }
    form?.addEventListener('reset', recount)
    return () => form?.removeEventListener('reset', recount)
  }, [saved])

  return <div>
    <label>Private feedback for your partner (optional)<textarea ref={field} name="note" maxLength={limit} defaultValue={saved} aria-describedby={hint} onInput={count} suppressHydrationWarning /></label>
    <p id={hint} className="hint count">{left !== undefined && `${left.toLocaleString('en-US')} ${left === 1 ? 'character' : 'characters'} left`}</p>
  </div>
}
