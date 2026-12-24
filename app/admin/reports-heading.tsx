'use client'

import { useEffect, useRef } from 'react'

// After paging, keyboard and screen reader users continue from the start of the new page.
export function ReportsHeading({ page }: { page: number }) {
  const heading = useRef<HTMLHeadingElement>(null)
  const shown = useRef(page)
  useEffect(() => {
    if (shown.current === page) return
    shown.current = page
    heading.current?.focus({ preventScroll: true })
  }, [page])
  return <h2 ref={heading} id="reports" tabIndex={-1}>Open reports</h2>
}
