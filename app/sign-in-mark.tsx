'use client'

import { useEffect } from 'react'

// Which sign-in a page was rendered for, and when. No session means that nobody was signed in.
type Mark = { session: string; at: number }

let newest: Mark = { session: '', at: 0 }
let channel: BroadcastChannel | undefined
const listeners: (() => void)[] = []

// For anything a tab remembers for its member. Runs when that sign-in ends or another one begins, in this tab or another.
export function onSignInEnd(forget: () => void) {
  listeners.push(forget)
}

// Null means that the member signed out.
function receive(mark: Mark | null) {
  // The browser or Next.js can show a page it kept from before.
  if (mark && mark.at <= newest.at) return
  if (mark?.session !== newest.session) for (const forget of listeners) forget()
  newest = mark ?? { ...newest, session: '' }
}

function tell(mark: Mark | null) {
  if (!channel && typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel('peermock-sign-in')
    channel.onmessage = ({ data }) => receive(data)
  }
  receive(mark)
  channel?.postMessage(mark)
}

export function SignInMark({ session, at }: Mark) {
  useEffect(() => tell({ session, at }), [session, at])
  return null
}

export function SignOut() {
  return <form action="/auth/sign-out" method="post" onSubmit={() => {
    tell(null)
    // Another tab can still remember something until the server has signed the member out. This page closes after that.
    window.addEventListener('pagehide', () => tell(null), { once: true })
  }}><button className="quiet">Sign out</button></form>
}
