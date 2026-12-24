'use client'

import { useSearchParams } from 'next/navigation'
import { Notice } from './ui'

// Follows the address in the browser, so a form can clear an outdated message without reloading the page.
export function PageNotice() {
  const query = useSearchParams()
  return <Notice error={query?.get('error') ?? undefined} done={query?.get('done') ?? undefined} />
}
