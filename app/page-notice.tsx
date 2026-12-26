'use client'

import { useSearchParams } from 'next/navigation'
import { useSyncExternalStore } from 'react'
import { pageNotice, type Messages } from '@/lib/page-messages'
import { Notice } from './ui'

type Done = Messages['done'] | null

let current: Done = null
let update = () => {}

function subscribe(listener: () => void) {
  update = listener
  return () => { current = null; update = () => {} }
}

// For a form that saved without leaving the page. Changing the address instead would cancel a link the member just followed.
export function showDone(message: Done) {
  current = message
  update()
}

// Follows the address in the browser, so a form can clear an outdated message without reloading the page.
export function PageNotice() {
  const query = useSearchParams()
  const saved = useSyncExternalStore(subscribe, () => current, () => null)
  const only = (name: string) => {
    const values = query?.getAll(name)
    return values?.length === 1 ? values[0] : undefined
  }
  return <Notice {...pageNotice(saved ? { done: saved } : { error: only('error'), done: only('done') })} />
}
