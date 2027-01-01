'use client'

import { useFormStatus } from 'react-dom'

export function RestoreButton({ nickname }: { nickname: string }) {
  const { pending } = useFormStatus()
  // The next member can move under the pointer once this one leaves the list, so the rest of a double click must not count.
  return <button className="secondary" aria-label={`Restore access for ${nickname}`} disabled={pending}
    onClick={(event) => { if (event.detail > 1) event.preventDefault() }}>Restore access</button>
}
