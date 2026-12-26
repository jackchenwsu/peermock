'use client'

import { useSearchParams } from 'next/navigation'
import { pageNotice } from '@/lib/page-messages'
import { Notice } from './ui'

// Follows the address in the browser, so a form can clear an outdated message without reloading the page.
export function PageNotice() {
  const query = useSearchParams()
  const only = (name: string) => {
    const values = query?.getAll(name)
    return values?.length === 1 ? values[0] : undefined
  }
  return <Notice {...pageNotice({ error: only('error'), done: only('done') })} />
}
