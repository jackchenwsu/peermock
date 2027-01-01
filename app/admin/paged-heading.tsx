'use client'

import { useEffect, useRef } from 'react'

// After paging, keyboard and screen reader users continue from the start of the new page.
export function PagedHeading({ id, page, children }: { id: string; page: number; children: string }) {
  const heading = useRef<HTMLHeadingElement>(null)
  const shown = useRef(page)
  useEffect(() => {
    if (shown.current === page) return
    shown.current = page
    heading.current?.focus({ preventScroll: true })
  }, [page])
  return <h2 ref={heading} id={id} tabIndex={-1}>{children}</h2>
}
