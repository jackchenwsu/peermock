'use client'

import { useActionState, useEffect, useRef, useState, type FormEvent } from 'react'
import type { Answer, Rejected } from './actions'
import { ownField } from '@/lib/domain'
import type { Messages } from '@/lib/page-messages'
import { showDone } from './page-notice'
import { onReturn, onSignInEnd } from './member-guard'

const unconfirmed = 'We couldn’t confirm that this was saved. What you wrote is still here. Check your connection and try again.'
// Sent nothing, so these can't say that something was not saved. The form can't tell an older version from unsaved changes.
const different = 'This form doesn’t match your saved feedback. It may hold an older version or changes you haven’t saved. Compare the two before you save, or use the saved version.'
const unchecked = 'We couldn’t check for newer saved feedback, so this form may show an older version. Check your connection, then open this session again.'

// Every field, so a changed outcome counts as much as changed text.
type Content = Record<string, string>
// React adds hidden fields of its own to a page the server rendered, so that it works without JavaScript.
// The fields are named with ownField. The content has their plain names.
const read = (form: HTMLFormElement) => Object.fromEntries([...new FormData(form)]
  .filter(([name]) => !name.startsWith('$ACTION')).map(([name, value]) => [name.split('.')[0], value])) as Content
// A select with nothing chosen is missing from the form's data. The server removes spaces around text.
// The version says which stored feedback the member started from. It is not something they wrote.
const same = (one: Content, other: Content) => Object.keys({ ...one, ...other })
  .every((name) => name === 'version' || (one[name] ?? '').trim() === (other[name] ?? '').trim())

type Send = {
  content: Content
  result: Promise<Answer<unknown> | undefined>
  // Unsure when no answer came. The server may have saved it or not, or may still do so.
  state: 'sending' | 'saved' | 'unsure' | 'rejected'
  // An unsure one from before it.
  before?: Send
}

// Whether the page shows this content as stored. A page from before the save still has the version the save started from.
// This says nothing about who stored it, so it must never decide that something may be replaced.
const arrived = (send: Send, stored: Content) => same({ ...send.content, ...stored }, send.content) && stored.version !== send.content.version

// The save each form is sending. It outlives the form, because the member can leave the page and come back before the answer.
// Sending nothing else until then is what stops an older version from replacing a newer one.
// A save that failed after the member left stays here until they come back. Only this tab has it, and only until that sign-in ends.
// Stored content also stays while a save is unsure, because Next.js keeps showing the page from before it.
const sends = new Map<string, Send>()
onSignInEnd(() => sends.clear())

// Forms this document has shown before. Next.js can show such a page again as it was, without asking the server.
const opened = new Set<string>()

type Status = { error: string; stored?: Content } | { saved: Content } | { waiting: Content }

// For a form on a session page. Whatever the server answers, the form keeps what the member typed after sending it,
// and nothing outside the form is rebuilt, so unsaved text in the other form stays too.
// Its fields set suppressHydrationWarning, because browser extensions change them before React starts.
// That covers only a field's own attributes, not the elements around it.
export function useDraftForm<Draft extends Content>({ action, member, id, button, done, stored, onAnswer }: {
  action: (previous: Answer<Draft>, form: FormData) => Promise<Answer<Draft>>
  member: string
  id: string
  button: string
  done: Messages['done']
  // What the server has, for a form that shows it.
  stored?: Draft
  // Runs with true once everything in the form is saved, and with false when something in it is not.
  onAnswer?: (saved: boolean) => void
}) {
  const path = `/mock/${id}`
  const key = `${member} ${id} ${button}`
  // Only for a form posted without JavaScript. It posts to this path, and the page comes back with the rejected draft in it.
  const [posted, post] = useActionState(action, null, path)
  const rejected = posted && 'error' in posted ? posted : null
  // Set when the member comes back to a form that was still sending, or that never learned whether it saved.
  const [resumed] = useState(() => {
    const send = sends.get(key)
    return send?.state === 'unsure' && stored && arrived(send, stored) ? undefined : send
  })
  // The save this form is sending or sent last.
  const latestSend = useRef(resumed)
  const [answer, setAnswer] = useState<Status | null>(rejected && { error: rejected.error, stored: rejected.stored })
  const [changed, setChanged] = useState(false)
  const element = useRef<HTMLFormElement>(null)
  const notice = useRef<HTMLParagraphElement>(null)
  // What the page found out by itself: stored feedback the form didn't start from, or that it couldn't check.
  const [found, setFound] = useState<{ notice: string; stored?: Content; matches?: boolean } | null>(null)
  // The stored version the member was asked about after a save, so the next save may replace it.
  // It stays out of the form, because a browser that restores the form would restore it without the question.
  const asked = useRef<string>(undefined)
  // The page can be older than the version the form has, until the server is asked.
  const kept = useRef<boolean>(undefined)
  const reading = useRef(0)
  // The stored version the form was last known to show, or null after the member sends or types something else.
  const shown = useRef<Content>(null)

  useEffect(() => {
    if (rejected) window.history.replaceState(null, '', path)
  }, [rejected, path])

  useEffect(() => { notice.current?.scrollIntoView({ block: 'nearest' }) }, [answer, found])

  function fill(next: Content) {
    const form = element.current!
    shown.current = { id, ...next }
    for (const [name, value] of Object.entries(next)) {
      const field = form.elements.namedItem(ownField(name, member)) as HTMLInputElement | null
      // The hidden id isn't an own field, and always matches.
      if (!field || field.value.trim() === value) continue
      field.value = value
      field.dispatchEvent(new Event('input', { bubbles: true }))
    }
    setVersion(next.version)
  }

  function setVersion(version: string) {
    const choice = element.current!.elements.namedItem(ownField('version', member)) as HTMLSelectElement
    choice.options[1].value = version
    for (const option of choice.options) option.selected = true
    asked.current = undefined
    setFound(null)
  }

  function content() {
    const current = read(element.current!)
    return asked.current ? { ...current, version: asked.current } : current
  }

  async function follow(send: Send) {
    // No answer at all, such as a lost connection, must not cost the member their text.
    const result = await send.result
    const rejection = result && 'error' in result ? result : undefined
    const saved = result !== undefined && !rejection
    send.state = saved ? 'saved' : rejection ? 'rejected' : 'unsure'
    // Not if the sign-in it was sent with has ended.
    const kept = sends.get(key) === send
    if (kept && saved) sends.delete(key)
    // The member left the page.
    if (!element.current) return
    if (kept && (rejection || !stored)) {
      sends.delete(key)
      // This answer says nothing about an unsure save before it, unless it came with the stored version.
      if (stored && send.before && !rejection?.stored) sends.set(key, send.before)
    }
    // Only the server knows which version this save became, or which one the member is about to see.
    if (rejection?.stored) {
      asked.current = rejection.stored.version
      setFound(null)
    } else if (result && 'saved' in result && result.saved) setVersion(result.saved)
    const differs = !same(send.content, read(element.current))
    setChanged(differs)
    onAnswer?.(saved && !differs)
    if (!saved) return setAnswer({ error: rejection?.error ?? unconfirmed, stored: rejection?.stored })
    if (differs) return setAnswer({ saved: send.content })
    shown.current = send.content
    setAnswer(null)
    showDone(done)
    // The browser would scroll back to a field with the cursor in it, and hide the message at the top.
    const focused = document.activeElement as HTMLInputElement | null
    if (focused?.form === element.current) focused.blur()
    window.scrollTo(0, 0)
  }

  useEffect(() => {
    if (resumed) void follow(resumed)
  }, [resumed])

  // Going back can show a page from before a save, and the stored version arrives later. Show it unless the member typed something else.
  // Then the form keeps the version it started from, also when the newer one looks like something sent from here. The server asks.
  function arrive(next: Content, current = true) {
    const now = content()
    const untouched = same(next, now) || Boolean(shown.current && same(shown.current, now))
    shown.current = null
    if (!untouched) {
      // The answer to a save says which version it became.
      if (!current || latestSend.current?.state === 'sending') return
      if (!next.outcome || now.version === next.version) return setFound(null)
      setFound({ notice: different, stored: next })
      // An earlier question was about another version.
      return setAnswer((last) => last && 'error' in last && last.stored ? null : last)
    }
    fill(next)
    const send = sends.get(key)
    if (send?.state !== 'unsure' || !arrived(send, next)) return
    sends.delete(key)
    setAnswer(null)
  }

  const latest = stored && JSON.stringify({ id, ...stored })
  useEffect(() => {
    if (!latest) return
    const next = JSON.parse(latest) as Content
    kept.current ??= opened.has(key)
    arrive(next, !kept.current)
    kept.current = false
    if (document.readyState === 'complete') return
    // Until then, the browser can still put back what an earlier visit had in the form.
    const loaded = () => { if (!latestSend.current) arrive(next) }
    window.addEventListener('load', loaded)
    return () => window.removeEventListener('load', loaded)
  }, [latest, member])

  // Asks the server what is stored now, for a page that comes back without having been loaded again.
  async function check() {
    const turn = ++reading.current
    const send = latestSend.current
    const state = send?.state
    const next: Content | undefined = await fetch(`${path}/feedback`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) })
      .then((response) => response.ok ? response.json() : undefined).catch(() => undefined)
    // A save since then knows better.
    if (!element.current || turn !== reading.current || state === 'sending' || latestSend.current !== send || send?.state !== state) return
    if (next?.member === member) return arrive({ id, outcome: next.outcome, note: next.note, version: next.version })
    if (read(element.current).outcome) setFound({ notice: unchecked })
  }

  useEffect(() => {
    if (!stored) return
    if (opened.has(key)) void check()
    opened.add(key)
    return onReturn(() => void check())
  }, [key])

  // Calling the action here, not through the form, leaves the fields exactly as typed.
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const sent = content()
    const sending = latestSend.current
    if (sending?.state === 'sending') {
      // A double click sends once. Anything newer has to wait for the answer, and the member is told so.
      if (same(sending.content, sent)) return
      setChanged(true)
      return setAnswer({ waiting: sending.content })
    }
    // Hidden while sending, so a repeated message is announced again.
    setAnswer(null)
    showDone(null)
    // The address may still say that something earlier worked.
    if (window.location.search) window.history.replaceState(null, '', path)
    shown.current = null
    const data = new FormData(event.currentTarget)
    if (asked.current) data.set(ownField('version', member), asked.current)
    const send: Send = { content: sent, result: action(null, data).catch(() => undefined), state: 'sending', before: sends.get(key) }
    latestSend.current = send
    sends.set(key, send)
    void follow(send)
  }

  // Going back to the version that was sent leaves nothing unsaved.
  function onInput(event: FormEvent<HTMLFormElement>) {
    const matches = Boolean(found?.stored && same(found.stored, read(event.currentTarget)))
    if (found && matches !== Boolean(found.matches)) setFound({ ...found, matches })
    if (!answer || 'error' in answer) return
    setChanged(!same('saved' in answer ? answer.saved : answer.waiting, read(event.currentTarget)))
  }

  return {
    draft: rejected?.draft ?? resumed?.content as Draft | undefined,
    form: { ref: element, action: post, onSubmit, onInput },
    // Feedback that is stored instead of what the form holds, for the member to compare.
    newer: found?.stored ? found.matches ? undefined : found.stored : answer && 'error' in answer ? answer.stored : undefined,
    use(next: Content) {
      fill(next)
      setAnswer(null)
    },
    // Browsers apply autoFocus only when the page loads with the error.
    message: answer && 'error' in answer
      ? <p ref={notice} className="notice error" role="alert" tabIndex={-1} autoFocus>{answer.error}</p>
      : answer && changed ? <p key={Object.keys(answer)[0]} ref={notice} className="notice" role="alert">{'saved' in answer
        ? `Your earlier version was saved. Your newer changes are not saved yet. Press “${button}” again to save them.`
        : `Your newer changes were not sent, because your earlier version is still being saved. When that finishes, press “${button}” again.`}</p>
      : found && !found.matches && <p key="found" ref={notice} className="notice" role="alert">{found.notice}</p>,
  }
}
