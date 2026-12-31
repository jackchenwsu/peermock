'use client'

import { useActionState, useEffect, useRef, useState, type FormEvent } from 'react'
import type { Rejected } from './actions'
import { ownField } from '@/lib/domain'
import type { Messages } from '@/lib/page-messages'
import { showDone } from './page-notice'

const unconfirmed = 'We couldn’t confirm that this was saved. What you wrote is still here. Check your connection and try again.'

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
  result: Promise<Rejected<unknown> | null | undefined>
  // Unsure when no answer came. The server may have saved it or not, or may still do so.
  state: 'sending' | 'saved' | 'unsure' | 'rejected'
  // The one before it that may be stored.
  before?: Send
}

// Whether the page's data shows that this was saved. A page from before the save still has the version the save started from.
const arrived = (send: Send, stored: Content) => same({ ...send.content, ...stored }, send.content) && stored.version !== send.content.version

// The save each form is sending. It outlives the form, because the member can leave the page and come back before the answer.
// Sending nothing else until then is what stops an older version from replacing a newer one.
// A save that failed after the member left stays here until they come back. Only this tab has it, and only for that member.
// Stored content also stays while a save is unsure, because Next.js keeps showing the page from before it.
const sends = new Map<string, Send>()

type Answer = { error: string; stored?: Content } | { saved: Content } | { waiting: Content }

// For a form on a session page. Whatever the server answers, the form keeps what the member typed after sending it,
// and nothing outside the form is rebuilt, so unsaved text in the other form stays too.
// Its fields set suppressHydrationWarning, because browser extensions change them before React starts.
// That covers only a field's own attributes, not the elements around it.
export function useDraftForm<Draft extends Content>({ action, member, id, button, done, stored, onAnswer }: {
  action: (previous: Rejected<Draft> | null, form: FormData) => Promise<Rejected<Draft> | null>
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
  const [rejected, post] = useActionState(action, null, path)
  // The latest content from this form that may be stored, also after it is confirmed.
  const sent = useRef(sends.get(key))
  // Set when the member comes back to a form that was still sending, or that never learned whether it saved.
  const [resumed] = useState(() => {
    const send = sends.get(key)
    return send?.state === 'unsure' && stored && arrived(send, stored) ? undefined : send
  })
  const [answer, setAnswer] = useState<Answer | null>(rejected && { error: rejected.error, stored: rejected.stored })
  const [changed, setChanged] = useState(false)
  const element = useRef<HTMLFormElement>(null)
  const notice = useRef<HTMLParagraphElement>(null)
  // The stored version the form was last known to show, or null after the member sends or types something else.
  const shown = useRef<Content>(null)

  useEffect(() => {
    if (rejected) window.history.replaceState(null, '', path)
  }, [rejected, path])

  useEffect(() => { notice.current?.scrollIntoView({ block: 'nearest' }) }, [answer])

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
    (element.current!.elements.namedItem(ownField('version', member)) as HTMLInputElement).value = version
  }

  async function follow(send: Send) {
    // Null means saved. No answer at all, such as a lost connection, must not cost the member their text.
    const result = await send.result
    send.state = result === null ? 'saved' : result ? 'rejected' : 'unsure'
    if (result === null) sends.delete(key)
    // The member left the page.
    if (!element.current) return
    if (result || !stored) sends.delete(key)
    if (result) {
      // This answer says nothing about the save before it, unless it came with the stored version.
      sent.current = result.stored ? undefined : send.before
      if (result.stored) setVersion(result.stored.version)
      else if (stored && send.before?.state === 'unsure') sends.set(key, send.before)
    }
    const differs = !same(send.content, read(element.current))
    setChanged(differs)
    onAnswer?.(result === null && !differs)
    if (result !== null) return setAnswer({ error: result?.error ?? unconfirmed, stored: result?.stored })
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
  // Then the form keeps the version it started from, unless the newer one is the member's own save from this form.
  const latest = stored && JSON.stringify({ id, ...stored })
  useEffect(() => {
    if (!latest) return
    const form = element.current!
    const next = JSON.parse(latest) as Content
    const current = read(form)
    const untouched = same(next, current) || Boolean(shown.current && same(shown.current, current))
    const send = sent.current
    const own = send && arrived(send, next)
    if (untouched) fill(next)
    else {
      shown.current = null
      if (own) setVersion(next.version)
    }
    if (!own || send.state !== 'unsure') return
    send.state = 'saved'
    sends.delete(key)
    setChanged(!untouched)
    setAnswer(untouched ? null : { saved: send.content })
  }, [latest, member])

  // The stored version can be an earlier save from this form whose answer was lost. Then there is nothing to ask the member.
  async function save(form: FormData, before?: Send) {
    const result = await action(null, form)
    const newer = result?.stored
    while (newer && before && !same({ id, ...newer }, before.content)) before = before.state === 'unsure' ? before.before : undefined
    if (!newer || !before) return result
    form.set(ownField('version', member), newer.version)
    return action(null, form)
  }

  // Calling the action here, not through the form, leaves the fields exactly as typed.
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const content = read(event.currentTarget)
    const sending = sends.get(key)
    if (sending?.state === 'sending') {
      // A double click sends once. Anything newer has to wait for the answer, and the member is told so.
      if (same(sending.content, content)) return
      setChanged(true)
      return setAnswer({ waiting: sending.content })
    }
    // Hidden while sending, so a repeated message is announced again.
    setAnswer(null)
    showDone(null)
    // The address may still say that something earlier worked.
    if (window.location.search) window.history.replaceState(null, '', path)
    shown.current = null
    const before = sent.current
    const send: Send = { content, result: save(new FormData(event.currentTarget), before).catch(() => undefined), state: 'sending', before }
    sent.current = send
    sends.set(key, send)
    void follow(send)
  }

  // Going back to the version that was sent leaves nothing unsaved.
  function onInput(event: FormEvent<HTMLFormElement>) {
    if (!answer || 'error' in answer) return
    setChanged(!same('saved' in answer ? answer.saved : answer.waiting, read(event.currentTarget)))
  }

  return {
    draft: rejected?.draft ?? resumed?.content as Draft | undefined,
    form: { ref: element, action: post, onSubmit, onInput },
    // Feedback that is stored instead of what the form holds, for the member to compare.
    newer: answer && 'error' in answer ? answer.stored : undefined,
    use(next: Content) {
      fill(next)
      setAnswer(null)
    },
    // Browsers apply autoFocus only when the page loads with the error.
    message: answer && ('error' in answer
      ? <p ref={notice} className="notice error" role="alert" tabIndex={-1} autoFocus>{answer.error}</p>
      : changed && <p key={Object.keys(answer)[0]} ref={notice} className="notice" role="alert">{'saved' in answer
        ? `Your earlier version was saved. Your newer changes are not saved yet. Press “${button}” again to save them.`
        : `Your newer changes were not sent, because your earlier version is still being saved. When that finishes, press “${button}” again.`}</p>),
  }
}
