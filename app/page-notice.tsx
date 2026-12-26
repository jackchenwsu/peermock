'use client'

import { useSearchParams } from 'next/navigation'
import { useSyncExternalStore } from 'react'
import { pageNotice } from '@/lib/page-messages'
import { Notice } from './ui'

let submitted = false
let update = () => {}

function subscribe(listener: () => void) {
  update = listener
  return () => { submitted = false; update = () => {} }
}

// For a form that saved without leaving the page. Changing the address instead would cancel a link the member just followed.
export function showSubmitted(shown: boolean) {
  submitted = shown
  update()
}

// Follows the address in the browser, so a form can clear an outdated message without reloading the page.
export function PageNotice() {
  const query = useSearchParams()
  const saved = useSyncExternalStore(subscribe, () => submitted, () => false)
  const only = (name: string) => {
    const values = query?.getAll(name)
    return values?.length === 1 ? values[0] : undefined
  }
  return <Notice {...pageNotice(saved ? { done: 'Submitted.' } : { error: only('error'), done: only('done') })} />
}
