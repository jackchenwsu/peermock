'use client'

import { useEffect, useSyncExternalStore } from 'react'

// `member` is who the server last confirmed for this tab: undefined before the first signed-in page, which has just
// come from the server, and null while nobody is confirmed.
type State = { member: string | null | undefined; status: 'checking' | 'failed' | 'signed-out' | 'removed' }

const start: State = { member: undefined, status: 'checking' }
let state = start
let update = () => {}
let attempt = 0
// Whose page is on screen, if it is a signed-in one.
let shown: string | undefined
// The browser kept this page and brought it back. Otherwise it stayed open the whole time.
let restored = false
let signingOut = false
let channel: BroadcastChannel | undefined
// Like `member`, but it stays while a page is hidden or nobody is confirmed.
let last: string | undefined
let forget = () => {}

// For what a tab remembers for its member outside the page. Runs when that sign-in ends or another member's begins, here or in another tab.
export function onSignInEnd(run: () => void) {
  forget = run
}

let returned = () => {}

// For what a page has to load again. Runs when the browser brought the page back and its member is confirmed.
export function onReturn(run: () => void) {
  returned = run
  return () => { returned = () => {} }
}

function set(next: State) {
  const changed = next.member && next.member !== state.member
  state = next
  if (next.member) {
    last = next.member
    restored = false
    delete document.documentElement.dataset.left
  }
  update()
  if (changed) channel?.postMessage(next.member)
}

function hide() {
  attempt++
  // An open dialog would keep the message below from being used.
  for (const dialog of document.querySelectorAll('dialog')) dialog.close()
  set({ member: null, status: 'checking' })
}

async function check() {
  hide()
  const current = attempt
  let member: string | null
  try {
    const response = await fetch('/auth/member', { cache: 'no-store', signal: AbortSignal.timeout(10_000) })
    if (!response.ok) throw new Error()
    member = (await response.json()).member
  } catch {
    if (current === attempt) set({ member: null, status: 'failed' })
    return
  }
  if (current !== attempt) return
  if (member !== last) forget()
  if (!shown || member === shown) {
    const back = shown && restored
    set({ member, status: 'checking' })
    if (back) returned()
    return
  }
  // A page that stayed open keeps unsaved text for its member, who may sign in again in another tab.
  if (!member && !restored) return set({ member, status: 'signed-out' })
  set({ member: null, status: 'removed' })
  // Loads the page for whoever is signed in now, and drops every other page this tab has in memory.
  window.location.reload()
}

function listen() {
  channel = new BroadcastChannel('member')
  channel.onmessage = ({ data }) => {
    if (!data) forget()
    if (state.status !== 'removed' && (!data || data !== state.member)) void check()
  }
}

if (typeof window !== 'undefined') {
  // The layout sets this if the page was left before this script loaded.
  if ('left' in document.documentElement.dataset) {
    restored = true
    state = { member: null, status: 'checking' }
  }
  listen()
  window.addEventListener('submit', ({ target }) => {
    signingOut = (target as HTMLFormElement).getAttribute('action') === '/auth/sign-out'
  })
  // The browser may keep the page from here on, so it has to be out of sight already when it comes back.
  window.addEventListener('pagehide', () => {
    hide()
    // By now the answer to signing out has arrived.
    if (signingOut) {
      forget()
      channel?.postMessage(null)
    }
    // An open channel can stop the browser from keeping the page.
    channel?.close()
  })
  window.addEventListener('pageshow', ({ persisted }) => {
    if (!persisted) return
    restored = true
    signingOut = false
    listen()
    void check()
  })
}

function subscribe(listener: () => void) {
  update = listener
  return () => { update = () => {} }
}

// Shows a signed-in page only to its own member, also when the browser or the app brings back an earlier one.
// While that is being checked, the page keeps what was typed but can't be seen or used.
export function MemberGuard({ member, children }: { member: string; children: React.ReactNode }) {
  const { member: confirmed, status } = useSyncExternalStore(subscribe, () => state, () => start)
  const open = confirmed === undefined || confirmed === member

  useEffect(() => {
    shown = member
    if (state.member === undefined) set({ member, status: 'checking' })
    else if (state.member !== member) void check()
    return () => { shown = undefined }
  }, [member])

  return <>
    {!open && <div className="guard">
      {status === 'failed' ? <>
        <p className="notice error" role="alert">We couldn’t check who is signed in, so this page is hidden. Check your connection and try again.</p>
        <button type="button" onClick={() => void check()}>Try again</button>
      </> : status === 'signed-out' ? <>
        <p className="notice" role="alert">You’re signed out, so this page is hidden. Sign in again in another tab to continue here.</p>
        <a className="button" href="/login" target="_blank">Sign in</a>
      </> : <p role="status">Checking your account…</p>}
    </div>}
    {status !== 'removed' && <div className="signed-in" inert={!open}>{children}</div>}
  </>
}
