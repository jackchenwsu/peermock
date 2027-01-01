import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { act, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Pool } from 'pg'
import { reportBooking, saveFeedback } from '../app/actions'
import { ownField } from '../lib/domain'
import type { Feedback } from '../lib/store'
import { newerFeedback } from '../lib/page-messages'
import { installDom } from './dom'

// React checks for a DOM when it loads, so install one first.
const container = installDom()
const { flushSync } = require('react-dom') as typeof import('react-dom')
const { createRoot } = require('react-dom/client') as typeof import('react-dom/client')

// The guard listens to the browser when it loads.
const heard: Record<string, (event: object) => void> = {}
const channels: Channel[] = []
class Channel {
  onmessage?: (event: { data: unknown }) => void
  constructor() { channels.push(this) }
  postMessage() {}
  close() {}
}
Object.assign(document, { documentElement: { dataset: {} }, querySelectorAll: () => [] })
Object.assign(window, { addEventListener: (type: string, listener: (event: object) => void) => { heard[type] = listener } })
Object.assign(globalThis, { BroadcastChannel: Channel })
const { MemberGuard } = require('../app/member-guard') as typeof import('../app/member-guard')
const { FeedbackForm } = require('../app/feedback-form') as typeof import('../app/feedback-form')
const { PageNotice } = require('../app/page-notice') as typeof import('../app/page-notice')
const { ReportForm } = require('../app/report-form') as typeof import('../app/report-form')
Reflect.deleteProperty(globalThis, 'BroadcastChannel')

// The module objects themselves, so the mocks reach the action.
const headers = require('next/headers')
const cache = require('next/cache')

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-key',
  DATABASE_URL: 'postgresql://127.0.0.1:1/unused',
})

const actor = { id: '00000000-0000-4000-8000-000000000001', email: 'alex@example.test' }
const partner = '00000000-0000-4000-8000-000000000002'
const booking = '00000000-0000-4000-8000-000000000004'
const tooLong = 'feedback must be between 0 and 1200 characters.'

function setup(t: TestContext, { signedIn = true, available = true, ended = true, suspended = false, scripted = true, existing = [] as readonly string[], answer = async () => {}, commit = async () => {}, feedback = {} as { stored?: Feedback } } = {}) {
  const session = { access_token: 'test', refresh_token: 'test', expires_at: Date.now() / 1000 + 3600, user: actor }
  const cookie = { name: 'sb-127-auth-token', value: JSON.stringify(session) }
  t.mock.method(headers, 'cookies', async () => ({ getAll: () => signedIn ? [cookie] : [] }))
  // Next.js adds this header when its scripts send a form. A form posted without them has none.
  t.mock.method(headers, 'headers', async () => new Headers(scripted ? { 'next-action': 'test' } : {}))
  t.mock.method(cache, 'revalidatePath', () => {})
  t.mock.method(globalThis, 'fetch', async () => Response.json(actor))
  const saved: Record<string, unknown>[] = []
  let writes = 0
  const query = async (sql: string, values: unknown[] = []) => {
    if (sql === 'commit') await commit()
    if (sql.includes('insert into')) await answer()
    if (sql.includes('from peermock.feedback')) return { rows: feedback.stored ? [feedback.stored] : [] }
    if (sql.includes('insert into peermock.feedback')) {
      saved.push({ outcome: values[2], note: values[3] })
      feedback.stored = { outcome: String(values[2]), note: String(values[3]), version: `v${++writes}` }
      return { rows: [{ version: feedback.stored.version }] }
    }
    if (sql.includes('insert into peermock.reports')) {
      if (existing.length) return { rows: [] }
      saved.push({ reason: values[3] })
      return { rows: [{ id: 'new' }] }
    }
    if (sql.includes('from peermock.reports')) return { rows: existing.filter((reason) => reason === values[2]) }
    if (sql.includes('from peermock.bookings')) return { rows: available ? [{ partner: 'sam', ended }] : [] }
    return { rows: [{ ...actor, approved_at: new Date(), suspended }] }
  }
  t.mock.method(Pool.prototype, 'query', query)
  t.mock.method(Pool.prototype, 'connect', async () => ({ query, release() {} }))
  return saved
}

function draft(note: string, outcome = 'completed') {
  const form = new FormData()
  form.set('id', booking)
  for (const [name, value] of Object.entries({ outcome, note })) form.set(ownField(name, actor.id), value)
  return form
}

for (const [name, note] of [
  ['one line break', `${'a'.repeat(600)}\r\n${'b'.repeat(599)}`],
  ['many line breaks', 'a\r\n'.repeat(599) + 'bc'],
]) {
  test(`accepts a 1,200-character note as a browser submits it: ${name}`, async (t) => {
    const saved = setup(t)
    assert.deepEqual(await saveFeedback(null, draft(note)), { saved: 'v1' })
    const [{ note: stored }] = saved
    assert.equal(stored, note.replaceAll('\r\n', '\n'))
    assert.equal(String(stored).length, 1200)
  })
}

const full = 'a\r\n'.repeat(599) + 'bc'
for (const [name, options, note, outcome, error] of [
  ['a note over the limit', {}, `${full}d`, 'no_show', tooLong],
  ['no outcome', {}, full, '', 'Choose a session outcome.'],
  ['a note over the limit, without scripts', { scripted: false }, `${full}d`, 'no_show', tooLong],
  ['no outcome, without scripts', { scripted: false }, full, '', 'Choose a session outcome.'],
  ['a session that is no longer available', { available: false }, full, 'no_show', 'This booking is no longer available.'],
  ['a session that has not ended', { ended: false }, full, 'no_show', 'You can leave feedback after the session ends.'],
  ['a signed-out member', { signedIn: false }, full, 'no_show', 'You’re signed out. Sign in again in another tab, then save here.'],
] as const) {
  test(`returns the draft with the error and saves nothing: ${name}`, async (t) => {
    const saved = setup(t, options)
    // A page rendered before its scripts load passes the state to the browser as JSON.
    const rejected = JSON.parse(JSON.stringify(await saveFeedback(null, draft(note, outcome))))
    assert.equal(rejected.error, error)
    assert.deepEqual(rejected.draft, { outcome, note: note.replaceAll('\r\n', '\n'), version: '' })
    assert.deepEqual(saved, [])
  })
}

test('keeps the typed note, outcome and count on screen with the error', async (t) => {
  const saved = setup(t)
  const addresses: string[] = []
  t.mock.method(window.history, 'replaceState', (_state: unknown, _title: string, url: string) => { addresses.push(url) })
  Object.assign(window, { location: { search: '?done=Feedback+saved.' } })
  t.after(() => Object.assign(window, { location: { search: '' } }))
  const root = createRoot(container as never)
  t.after(() => flushSync(() => root.unmount()))
  flushSync(() => root.render(createElement(FeedbackForm, { member: actor.id, id: booking, outcome: 'completed', note: 'Saved.', version: 'v0' })))
  const [form] = container.all('form')
  const [note] = container.all('textarea')
  const [, outcome] = container.all('select')
  let resets = 0
  Object.assign(form, { reset: () => { resets++ } })
  const alert = () => form.all('p').find((item) => item.attributes.get('role') === 'alert')?.text

  assert.deepEqual([note.value, outcome.value, alert()], ['Saved.', 'completed', undefined])
  outcome.value = 'no_show'
  for (const typed of ['b\n'.repeat(601), 'c\n'.repeat(602)]) {
    note.value = typed
    flushSync(() => note.dispatch('input'))
    flushSync(() => form.dispatch('submit'))
    // Hidden while saving, so a repeated error is announced again.
    assert.equal(alert(), undefined)
    for (let wait = 0; wait < 100 && !alert(); wait++) await new Promise((resolve) => setTimeout(resolve, 5))
    assert.deepEqual([note.value, outcome.value, alert()], [typed, 'no_show', tooLong])
    assert.ok(form.all('p').some((item) => item.text === '0 characters left'))
  }
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(resets, 0)
  assert.deepEqual([...new Set(addresses)], [`/mock/${booking}`])
  assert.deepEqual(saved, [])
})

function report(reason: string) {
  const form = new FormData()
  form.set('id', booking)
  form.set(ownField('reason', actor.id), reason)
  return form
}

const fullReason = 'a\r\n'.repeat(299) + 'bc'
const reasonLength = 'report reason must be between 4 and 600 characters.'

for (const [name, reason] of [
  ['one line break', `${'a'.repeat(300)}\r\n${'b'.repeat(299)}`],
  ['many line breaks', fullReason],
]) {
  test(`accepts a 600-character report reason as a browser submits it: ${name}`, async (t) => {
    const saved = setup(t)
    assert.equal(await reportBooking(null, report(reason)), null)
    assert.deepEqual(saved, [{ reason: reason.replaceAll('\r\n', '\n') }])
    assert.equal(String(saved[0].reason).length, 600)
  })
}

for (const scripted of [true, false]) {
  test(`a session form is saved for the member it was shown to, and for nobody else: ${scripted ? 'with' : 'without'} scripts`, async (t) => {
    const saved = setup(t, { scripted })
    for (const [run, fields, again] of [
      [saveFeedback, { outcome: 'no_show', note: 'Clear plan.' }, 'save'],
      [reportBooking, { reason: 'No link.' }, 'submit'],
    ] as const) {
      const form = (member: string) => {
        const data = new FormData()
        data.set('id', booking)
        for (const [name, value] of Object.entries(fields)) data.set(ownField(name, member), value)
        return data
      }
      // Without scripts, nothing comes back to show in the form.
      const other = await run(null, form(partner))
      assert.equal(other && 'error' in other ? other.error : undefined, scripted ? `You’re signed out. Sign in again in another tab, then ${again} here.` : undefined)
      assert.deepEqual(saved, [])
      // Without scripts, saving ends in a redirect.
      await run(null, form(actor.id)).catch((redirect) => { assert.ok(redirect.digest) })
      assert.deepEqual(saved.splice(0), [fields])
    }
  })
}

test('a session form that names no member is not saved, and its text stays in the form', async (t) => {
  const saved = setup(t)
  for (const [run, fields] of [
    [saveFeedback, { outcome: 'no_show', note: 'Clear plan.' }],
    [reportBooking, { reason: 'No link.' }],
  ] as const) {
    const form = new FormData()
    for (const [name, value] of Object.entries({ id: booking, ...fields })) form.set(name, value)
    assert.deepEqual(await run(null, form), {
      error: 'This page is out of date, so nothing was saved. Copy what you wrote, reload the page and enter it again.',
      draft: run === saveFeedback ? { ...fields, version: '' } : fields,
    })
  }
  assert.deepEqual(saved, [])
})

for (const [name, options, reason, error] of [
  ['over the limit', {}, `${fullReason}d`, reasonLength],
  // The line break counts once here too, so this is three characters.
  ['too short', {}, 'a\r\nb', reasonLength],
  ['over the limit, without scripts', { scripted: false }, `${fullReason}d`, reasonLength],
  ['a session that is no longer available', { available: false }, fullReason, 'This booking is no longer available.'],
  ['a suspended member', { suspended: true }, fullReason, 'You don’t have permission to perform this action.'],
  ['a signed-out member', { signedIn: false }, fullReason, 'You’re signed out. Sign in again in another tab, then submit here.'],
] as const) {
  test(`returns the report reason with the error and saves nothing: ${name}`, async (t) => {
    const saved = setup(t, options)
    const rejected = JSON.parse(JSON.stringify(await reportBooking(null, report(reason))))
    assert.deepEqual(rejected, { error, draft: { reason: reason.replaceAll('\r\n', '\n') } })
    assert.deepEqual(saved, [])
  })
}

const duplicate = 'This report was not saved again. We already have one from you with exactly this text. If you have something new to add, change the text first.'
const earlier = 'This report was not saved. We already have an earlier report from you for this session, so we can’t add another right now.'

for (const [name, options, text, error] of [
  ['the same text', {}, 'No link.\r\nTwice.', duplicate],
  ['the same text, without scripts', { scripted: false }, 'No link.\r\nTwice.', duplicate],
  ['new text', {}, 'New details.', earlier],
] as const) {
  test(`a repeat report that is not saved keeps the reason and never says it was submitted: ${name}`, async (t) => {
    const saved = setup(t, { ...options, existing: ['No link.\nTwice.'] })
    const rejected = await reportBooking(null, report(text))
    assert.deepEqual(rejected, { error, draft: { reason: text.replaceAll('\r\n', '\n') } })
    assert.deepEqual(saved, [])
  })
}

for (const [kind, message, run] of [
  ['feedback', 'Feedback saved.', () => saveFeedback(null, draft('Clear plan.'))],
  ['report', 'Report submitted.', () => reportBooking(null, report('No link.'))],
] as const) {
  test(`redirects a ${kind} form sent without scripts once it is saved`, async (t) => {
    setup(t, { scripted: false })
    await assert.rejects(run(), (redirect: { digest?: string }) => redirect.digest?.split(';')[2] === `/mock/${booking}?done=${encodeURIComponent(message)}`)
  })
}

const permission = 'You don’t have permission to perform this action.'
const unavailable = 'This booking is no longer available.'
const early = 'You can leave feedback after the session ends.'
const send = {
  feedback: () => saveFeedback(null, draft('Clear plan.')),
  report: () => reportBooking(null, report('No meeting link.')),
}

for (const [kind, name, options, error] of [
  ['feedback', 'a signed-out member', { signedIn: false }, null],
  ['feedback', 'a suspended member', { suspended: true }, permission],
  ['feedback', 'a session that is no longer available', { available: false }, unavailable],
  ['feedback', 'a session that has not ended', { ended: false }, early],
  ['report', 'a signed-out member', { signedIn: false }, null],
  ['report', 'a suspended member', { suspended: true }, permission],
  ['report', 'a session that is no longer available', { available: false }, unavailable],
  ['report', 'an earlier report with other text', { existing: ['Other text.'] }, earlier],
] as const) {
  test(`redirects a ${kind} form sent without scripts and saves nothing: ${name}`, async (t) => {
    const saved = setup(t, { ...options, scripted: false })
    await assert.rejects(send[kind](), (failure: { digest?: string }) => {
      const path = error ? `/mock/${booking}?error=${encodeURIComponent(error)}` : '/login'
      assert.equal(failure.digest?.split(';')[2], path)
      return true
    })
    assert.deepEqual(saved, [])
  })
}

test('keeps the typed reason in the open report section, and the error off the feedback form', async (t) => {
  const saved = setup(t)
  const root = createRoot(container as never)
  t.after(() => flushSync(() => root.unmount()))
  flushSync(() => root.render([
    createElement(FeedbackForm, { key: 'feedback', member: actor.id, id: booking, outcome: '', note: '', version: '0' }),
    createElement(ReportForm, { key: 'report', member: actor.id, id: booking }),
  ]))
  const [details] = container.all('details')
  const [feedback, form] = container.all('form')
  const [note, reason] = container.all('textarea')
  let resets = 0
  Object.assign(form, { reset: () => { resets++ } })
  const alert = (within: typeof form) => within.all('p').find((item) => item.attributes.get('role') === 'alert')?.text

  assert.equal(details.attributes.has('open'), false)
  note.value = 'Unsaved note'
  for (const typed of ['b\n'.repeat(301), 'c\n'.repeat(302)]) {
    reason.value = typed
    flushSync(() => form.dispatch('submit'))
    assert.equal(alert(form), undefined)
    // The member closes the section while the report is being sent.
    details.removeAttribute('open')
    for (let wait = 0; wait < 100 && !alert(form); wait++) await new Promise((resolve) => setTimeout(resolve, 5))
    assert.deepEqual([reason.value, alert(form), details.attributes.has('open')], [typed, reasonLength, true])
    assert.deepEqual([note.value, alert(feedback)], ['Unsaved note', undefined])
  }
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(resets, 0)
  assert.deepEqual(saved, [])
})

const newer = (button: string) => `Your earlier version was saved. Your newer changes are not saved yet. Press “${button}” again to save them.`
const waitFor = (button: string) => `Your newer changes were not sent, because your earlier version is still being saved. When that finishes, press “${button}” again.`
const lost = 'We couldn’t confirm that this was saved. What you wrote is still here. Check your connection and try again.'

// Both forms as the session page shows them. The server saves only when the test lets it answer.
let pages = 0
function page(t: TestContext, { stored = { outcome: '', note: '' } } = {}) {
  const waiting: { resolve: () => void; reject: (error: Error) => void }[] = []
  const first = stored.outcome ? 'v0' : '0'
  // Without `reads`, a page that comes back can't ask what is stored.
  const server: { stored?: Feedback; reads: boolean; asked: number; meanwhile?: () => void } = { stored: stored.outcome ? { ...stored, version: first } : undefined, reads: true, asked: 0 }
  let lose = false
  // Feedback that was sent without an answer stays in the browser tab, so each test has its own page.
  const id = booking.replace(/...$/, String(100 + ++pages))
  const saved = setup(t, {
    answer: () => new Promise<void>((resolve, reject) => waiting.push({ resolve, reject })),
    commit: async () => { if (lose) { lose = false; throw new Error('Connection lost') } },
    feedback: server,
  })
  t.mock.method(globalThis, 'fetch', async (url: unknown) => {
    if (url !== `/mock/${id}/feedback`) return Response.json(actor)
    server.asked++
    server.meanwhile?.()
    return server.reads ? Response.json({ member: actor.id, outcome: '', note: '', version: '0', ...server.stored }) : new Response(null, { status: 503 })
  })
  // Feedback that is not what the server has now comes from a page the browser kept.
  const versioned = (feedback: { outcome: string; note: string }) => ({
    ...feedback, version: server.stored?.outcome === feedback.outcome && server.stored.note === feedback.note ? server.stored.version : first,
  })
  // Lets act run React's work here. The tests above let React schedule its own.
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  let root = createRoot(container as never)
  t.after(() => {
    act(() => root.unmount())
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
  })
  // The page as the server rendered it with this feedback.
  const show = (feedback = stored, member = actor.id) => act(() => root.render([
    createElement(PageNotice, { key: 'notice' }),
    createElement(FeedbackForm, { key: 'feedback', member, id, ...versioned(feedback) }),
    createElement(ReportForm, { key: 'report', member, id }),
  ]))
  show()
  // The save takes a few turns of the event loop. Then act finishes everything React has left to do, however long that takes.
  // A fixed delay can end first on a busy computer, because React continues slow work in a later turn.
  const settle = (start: () => void) => act(async () => {
    start()
    for (let turn = 0; turn < 10; turn++) await new Promise((resolve) => setImmediate(resolve))
  })
  return {
    saved, waiting, show, server, settle,
    // The form's stored version. Empty when a browser restored the form and the version was no longer in the page.
    get version() { return String(this.versions.at(-1)) },
    get versions() { return new FormData(this.feedback as never).getAll(ownField('version', actor.id)) },
    forget() { Object.assign(container.all('option')[1], { selected: false }) },
    get feedback() { return container.all('form')[0] },
    get reporting() { return container.all('form')[1] },
    get note() { return container.all('textarea')[0] },
    get reason() { return container.all('textarea')[1] },
    get outcome() { return container.all('select')[1] },
    get details() { return container.all('details')[0] },
    messages: () => container.all('p').filter((item) => item.attributes.has('role')).map((item) => item.text),
    type(field: ReturnType<typeof container.all>[number], value: string) {
      field.value = value
      act(() => { field.dispatch('input') })
    },
    submit: (form: ReturnType<typeof container.all>[number]) => settle(() => form.dispatch('submit')),
    async answer(error?: Error) {
      const next = waiting.shift()!
      await settle(() => error ? next.reject(error) : next.resolve())
    },
    // The save is stored, but its answer never arrives.
    async lose() { lose = true; await this.answer() },
    links: () => container.all('a'),
    notice: () => container.all('div').filter((item) => item.attributes.get('class') === 'notice').map((item) => item.text),
    leave() { act(() => root.unmount()) },
    // Back shows the page the browser kept, which can be older than what is stored now.
    async back(feedback = stored, member = actor.id) {
      root = createRoot(container as never)
      await settle(() => show(feedback, member))
    },
  }
}

for (const [name, edit, message] of [
  ['the note', { note: 'Second', outcome: 'completed' }, newer('Save feedback')],
  ['only the outcome', { note: 'First', outcome: 'no_show' }, newer('Save feedback')],
  ['nothing in the end', { note: 'First', outcome: 'completed' }, 'Feedback saved.'],
] as const) {
  test(`feedback changed while it is being sent: ${name}`, async (t) => {
    const on = page(t)
    on.type(on.note, 'First')
    on.type(on.outcome, 'completed')
    await on.submit(on.feedback)
    on.type(on.note, 'Something else')
    on.type(on.note, edit.note)
    on.type(on.outcome, edit.outcome)
    await on.answer()
    assert.deepEqual(on.messages(), [message])
    assert.deepEqual([on.note.value, on.outcome.value], [edit.note, edit.outcome])
    assert.deepEqual(on.saved, [{ note: 'First', outcome: 'completed' }])

    // A confirmed save refreshes the page.
    on.show({ note: 'First', outcome: 'completed' })
    await on.submit(on.feedback)
    assert.deepEqual(on.messages(), [])
    await on.answer()
    assert.deepEqual(on.messages(), ['Feedback saved.'])
    assert.deepEqual(on.saved[1], edit)
  })
}

test('a report changed while it is being sent stays in the open section until it is saved', async (t) => {
  const on = page(t)
  on.type(on.reason, 'First reason')
  await on.submit(on.reporting)
  on.type(on.reason, 'Second reason')
  on.details.removeAttribute('open')
  await on.answer()
  assert.deepEqual(on.messages(), [newer('Submit report')])
  assert.deepEqual([on.reason.value, on.details.attributes.has('open')], ['Second reason', true])

  // Nothing is unsaved while the form holds the saved version.
  on.type(on.reason, 'First reason')
  assert.deepEqual(on.messages(), [])
  on.type(on.reason, 'Second reason')
  assert.deepEqual(on.messages(), [newer('Submit report')])

  await on.submit(on.reporting)
  await on.answer()
  assert.deepEqual(on.messages(), ['Report submitted.'])
  assert.deepEqual([on.reason.value, on.details.attributes.has('open')], ['', false])
  assert.deepEqual(on.saved, [{ reason: 'First reason' }, { reason: 'Second reason' }])
})

test('saving one session form keeps unsaved content in the other', async (t) => {
  const on = page(t)
  on.type(on.reason, 'Unsent reason')
  on.type(on.note, 'First')
  on.type(on.outcome, 'completed')
  await on.submit(on.feedback)
  await on.answer()
  assert.deepEqual([on.messages(), on.reason.value], [['Feedback saved.'], 'Unsent reason'])

  on.type(on.note, 'Unsaved note')
  on.type(on.outcome, 'no_show')
  await on.submit(on.reporting)
  await on.answer()
  assert.deepEqual([on.messages(), on.note.value, on.outcome.value], [['Report submitted.'], 'Unsaved note', 'no_show'])
})

test('a save that gets no answer keeps the newer content', async (t) => {
  const on = page(t)
  on.type(on.note, 'First')
  on.type(on.outcome, 'completed')
  await on.submit(on.feedback)
  on.type(on.note, 'Second')
  await on.answer(new Error('Connection lost'))
  assert.deepEqual(on.messages(), [lost])
  assert.deepEqual([on.note.value, on.saved], ['Second', []])
})

test('pressing save while sending never sends twice, and says when newer changes were not sent', async (t) => {
  const on = page(t)
  on.type(on.note, 'First')
  on.type(on.outcome, 'completed')
  await on.submit(on.feedback)
  await on.submit(on.feedback)
  assert.deepEqual(on.messages(), [])
  on.type(on.note, 'Second')
  await on.submit(on.feedback)
  assert.deepEqual([on.messages(), on.note.value, on.waiting.length], [[waitFor('Save feedback')], 'Second', 1])
  on.type(on.note, 'First')
  assert.deepEqual(on.messages(), [])
  on.type(on.note, 'Second')
  assert.deepEqual(on.messages(), [waitFor('Save feedback')])
  await on.answer()
  assert.deepEqual([on.messages(), on.waiting.length], [[newer('Save feedback')], 0])
  await on.submit(on.feedback)
  await on.answer()
  assert.deepEqual([on.messages(), on.saved.map((item) => item.note)], [['Feedback saved.'], ['First', 'Second']])
})

// Leaving the page removes the forms, and coming back creates new ones. The links, the history and a reload need a real browser.
for (const [form, field, button, done] of [
  ['feedback', 'note', 'Save feedback', 'Feedback saved.'], ['reporting', 'reason', 'Submit report', 'Report submitted.'],
] as const) {
  test(`an older version never replaces one saved after coming back: ${form}`, async (t) => {
    const on = page(t)
    if (form === 'feedback') on.type(on.outcome, 'completed')
    on.type(on[field], 'Version A')
    await on.submit(on[form])
    on.type(on[field], 'Version B')
    await on.submit(on[form])
    on.leave()
    await on.back()
    if (form === 'feedback') on.type(on.outcome, 'completed')
    on.type(on[field], 'Version C')
    await on.submit(on[form])
    while (on.waiting.length) await on.answer()
    // A member who is told that C is not saved presses again.
    if (on.messages().includes(newer(button))) {
      assert.equal(on[field].value, 'Version C')
      await on.submit(on[form])
      while (on.waiting.length) await on.answer()
    }
    assert.deepEqual(on.saved.map((item) => item.note ?? item.reason), ['Version A', 'Version C'])
    assert.deepEqual(on.messages(), [done])
  })
}

const old = { outcome: 'completed', note: 'Old' }
const edited = { outcome: 'no_show', note: 'Edited' }

for (const [name, answerFirst] of [['before', false], ['after', true]] as const) {
  test(`going back ${name} the answer ends with the stored feedback in the form`, async (t) => {
    const on = page(t, { stored: old })
    // React adds a field like this to the first page only, for a form posted without JavaScript.
    const hidden = Object.assign(document.createElement('input'), { name: '$ACTION_KEY', value: 'k' })
    on.feedback.appendChild(hidden as never)
    on.type(on.note, edited.note)
    on.type(on.outcome, edited.outcome)
    await on.submit(on.feedback)
    on.leave()
    if (answerFirst) await on.answer()
    await on.back()
    if (!answerFirst) await on.answer()
    on.show(edited)
    assert.deepEqual([on.note.value, on.outcome.value], [edited.note, edited.outcome])
    assert.ok(on.feedback.all('p').some((item) => item.text === '1,194 characters left'))
    assert.deepEqual(on.messages(), answerFirst ? [] : ['Feedback saved.'])
    assert.deepEqual(on.saved, [edited])
  })

  test(`something typed after going back ${name} the answer is kept`, async (t) => {
    const on = page(t, { stored: old })
    on.type(on.note, edited.note)
    await on.submit(on.feedback)
    on.leave()
    if (answerFirst) await on.answer()
    await on.back()
    on.type(on.note, 'Newer')
    if (!answerFirst) await on.answer()
    on.show({ ...old, note: edited.note })
    assert.equal(on.note.value, 'Newer')
    assert.deepEqual(on.messages(), answerFirst ? [] : [newer('Save feedback')])
  })
}

test('typing the old text again while sending is a change that a refresh keeps', async (t) => {
  const on = page(t, { stored: old })
  on.type(on.note, edited.note)
  await on.submit(on.feedback)
  on.type(on.note, old.note)
  await on.answer()
  on.show({ ...old, note: edited.note })
  assert.deepEqual([on.note.value, on.messages()], [old.note, [newer('Save feedback')]])
})

for (const [name, answerFirst] of [['before', false], ['after', true]] as const) {
  test(`a save that fails ${name} the member comes back returns with its text and error, to that member only`, async (t) => {
    const on = page(t, { stored: old })
    on.type(on.note, edited.note)
    on.type(on.reason, 'Unsent reason')
    await on.submit(on.feedback)
    await on.submit(on.reporting)
    on.leave()
    const fail = async () => { while (on.waiting.length) await on.answer(new Error('Connection lost')) }
    if (answerFirst) await fail()
    await on.back(old, 'someone-else')
    assert.deepEqual([on.note.value, on.reason.value, on.details.attributes.has('open'), on.messages()], ['Old', '', false, []])
    on.leave()
    await on.back()
    if (!answerFirst) await fail()
    assert.deepEqual([on.note.value, on.reason.value, on.details.attributes.has('open'), on.messages()], [edited.note, 'Unsent reason', true, [lost, lost]])
    assert.deepEqual(on.saved, [])
  })
}

const different = 'This form doesn’t match your saved feedback. It may hold an older version or changes you haven’t saved. Compare the two before you save, or use the saved version.'
const unchecked = 'We couldn’t check for newer saved feedback, so this form may show an older version. Check your connection, then open this session again.'
const copy = 'Your saved feedback · CompletedNewestUse saved version'

// What a browser does with a form it restores before the page has finished loading. Its version is no longer in the page.
test('older text that the browser puts back is shown with the stored feedback before any save', async (t) => {
  const on = page(t, { stored: { outcome: 'completed', note: 'Newest' } })
  on.note.value = 'Older'
  on.forget()
  act(() => heard.load({}))
  const expected = [different, copy, 'Older', '']
  const now = () => [...on.messages(), ...on.notice(), on.note.value, on.version]
  assert.deepEqual([now(), on.saved, on.server.asked], [expected, [], 0])

  // Typing the stored text leaves nothing to compare, and still allows no replacement.
  on.type(on.note, 'Newest')
  assert.deepEqual(now(), ['Newest', ''])
  on.type(on.note, 'Older')
  assert.deepEqual(now(), expected)

  await on.submit(on.feedback)
  assert.deepEqual([on.messages(), on.notice(), on.saved], [[newerFeedback], [copy], []])
  // The browser must not restore the answer to that question without the question.
  assert.equal(on.version, '')
  await on.submit(on.feedback)
  await on.answer()
  assert.deepEqual([on.messages(), on.notice(), on.server.stored?.note], [['Feedback saved.'], [], 'Older'])
})

// Safari doesn't remember a list with nothing chosen. On the next visit it would take the page's version for the older text.
test('the form always has the empty version chosen, for a browser to restore', async (t) => {
  const on = page(t, { stored: { outcome: 'completed', note: 'Newest' } })
  assert.deepEqual(on.versions, ['', 'v0'])
  on.type(on.note, 'Edited')
  await on.submit(on.feedback)
  await on.answer()
  assert.deepEqual(on.versions, ['', on.server.stored?.version])
})

test('the stored feedback can be used instead of older text before any save', async (t) => {
  const on = page(t, { stored: { outcome: 'completed', note: 'Newest' } })
  on.note.value = 'Older'
  on.forget()
  act(() => heard.load({}))
  Object.assign(on.links()[0], { closest: () => on.feedback })
  Object.assign(on.feedback, { querySelector: () => on.note })
  act(() => { on.links()[0].dispatch('click', { button: 0 }) })
  assert.deepEqual([on.note.value, on.version, on.messages(), on.notice(), on.saved], ['Newest', 'v0', [], [], []])
})

for (const [name, stored, change] of [
  ['unsaved changes that started from the stored version', { outcome: 'completed', note: 'Newest' }, { note: 'Unsent' }],
  ['the stored text', { outcome: 'completed', note: 'Newest' }, { version: '' }],
  ['a first visit', { outcome: 'completed', note: 'Newest' }, {}],
  ['nothing stored', { outcome: '', note: '' }, { note: 'Unsent', version: '' }],
] as const) {
  test(`a page that loads says nothing about ${name}`, async (t) => {
    const on = page(t, { stored })
    if ('note' in change) on.note.value = change.note
    if ('version' in change) on.forget()
    act(() => heard.load({}))
    assert.deepEqual([on.messages(), on.notice(), on.note.value], [[], [], 'note' in change ? change.note : stored.note])
  })
}

for (const typed of [false, true]) {
  test(`going back in the app to a page from before newer feedback ${typed ? 'keeps changes made meanwhile and shows it' : 'shows it in the form'}`, async (t) => {
    const on = page(t, { stored: old })
    on.leave()
    on.server.stored = { outcome: 'completed', note: 'Newest', version: 'other' }
    if (!typed) {
      await on.back()
      assert.deepEqual([on.note.value, on.version, on.messages(), on.notice()], ['Newest', 'other', [], []])
      return
    }
    on.server.meanwhile = () => { on.note.value = 'Unsent' }
    await on.back()
    assert.deepEqual([on.note.value, on.version, on.messages(), on.notice()], ['Unsent', 'v0', [different], [copy]])
  })
}

test('a page that comes back and can’t ask for newer feedback says so', async (t) => {
  const on = page(t, { stored: old })
  on.leave()
  on.server.reads = false
  await on.back()
  assert.deepEqual([on.note.value, on.messages(), on.notice()], ['Old', [unchecked], []])
  on.leave()
  on.server.reads = true
  await on.back()
  assert.deepEqual([on.note.value, on.messages()], ['Old', []])
})

test('stored feedback that is read while a save is sent changes nothing', async (t) => {
  const on = page(t, { stored: old })
  on.leave()
  let arrive = () => {}
  const late = new Promise<Response>((resolve) => { arrive = () => resolve(Response.json({ member: actor.id, ...old, version: 'v0' })) })
  t.mock.method(globalThis, 'fetch', (url: unknown) => String(url).endsWith('/feedback') ? late : Promise.resolve(Response.json(actor)))
  await on.back()
  on.type(on.note, 'Edited')
  await on.submit(on.feedback)
  await on.answer()
  await on.settle(arrive)
  assert.deepEqual([on.note.value, on.messages(), on.server.stored?.note], ['Edited', ['Feedback saved.'], 'Edited'])
})

const loseSave = async (t: TestContext) => {
  const on = page(t, { stored: old })
  on.type(on.note, 'Sent')
  await on.submit(on.feedback)
  await on.lose()
  assert.deepEqual([on.messages(), on.server.stored?.note], [[lost], 'Sent'])
  return on
}

test('going back after a lost answer shows what was sent, not the older feedback, every time', async (t) => {
  const on = await loseSave(t)
  on.server.reads = false
  for (let visit = 0; visit < 2; visit++) {
    on.leave()
    await on.back()
    assert.deepEqual([on.note.value, on.messages()], ['Sent', [lost]])
  }
  // A rejection of something newer says nothing about the lost save.
  on.type(on.note, 'x'.repeat(1201))
  await on.submit(on.feedback)
  assert.deepEqual(on.messages(), [tooLong])
  on.leave()
  await on.back()
  assert.deepEqual([on.note.value, on.messages()], ['Sent', [lost]])

  // The same text again is no conflict, and nothing is written twice.
  await on.submit(on.feedback)
  assert.deepEqual([on.messages(), on.saved.length], [['Feedback saved.'], 1])
})

test('going back after a lost answer asks the server, which settles it or has something newer', async (t) => {
  const on = await loseSave(t)
  on.leave()
  await on.back()
  assert.deepEqual([on.note.value, on.messages(), on.notice()], ['Sent', [], []])

  on.type(on.note, 'Sent again')
  await on.submit(on.feedback)
  await on.lose()
  on.server.stored = { outcome: 'completed', note: 'Newest', version: 'other' }
  on.leave()
  await on.back()
  assert.deepEqual([on.note.value, on.messages(), on.notice()], ['Sent again', [lost], [copy]])
  await on.submit(on.feedback)
  assert.deepEqual([on.messages(), on.server.stored.note], [[newerFeedback], 'Newest'])
})

test('a current page settles a lost answer', async (t) => {
  const on = await loseSave(t)
  on.leave()
  await on.back({ ...old, note: 'Sent' })
  assert.deepEqual([on.note.value, on.messages()], ['Sent', []])
  on.leave()
  // Nothing is left to bring back later.
  await on.back({ ...old, note: 'Sent' })
  assert.deepEqual([on.note.value, on.messages()], ['Sent', []])
})

for (const [name, refreshed] of [['', false], [', also when the page shows it', true]] as const) {
  test(`edits after a lost answer do not replace the same text without asking${name}`, async (t) => {
    const on = await loseSave(t)
    on.type(on.note, 'Edited')
    // Nothing tells the form whether this is its own save.
    on.server.stored = { ...on.server.stored!, version: 'other' }
    if (refreshed) {
      on.show({ ...old, note: 'Sent' })
      assert.deepEqual([on.messages(), on.notice()], [[lost], ['Your saved feedback · CompletedSentUse saved version']])
    }
    await on.submit(on.feedback)
    assert.deepEqual([on.note.value, on.messages(), on.server.stored.note], ['Edited', [newerFeedback], 'Sent'])
    assert.deepEqual(on.notice(), ['Your saved feedback · CompletedSentUse saved version'])
    await on.submit(on.feedback)
    await on.answer()
    assert.deepEqual([on.messages(), on.server.stored.note], [['Feedback saved.'], 'Edited'])
  })
}

test('once the server confirms the same text again, edits continue from it', async (t) => {
  const on = await loseSave(t)
  await on.submit(on.feedback)
  assert.deepEqual([on.messages(), on.saved.length], [['Feedback saved.'], 1])
  on.type(on.note, 'Continued')
  await on.submit(on.feedback)
  await on.answer()
  assert.deepEqual([on.messages(), on.server.stored?.note], [['Feedback saved.'], 'Continued'])
})

test('what was sent without an answer is forgotten when the sign-in ends or another member’s begins', async (t) => {
  Object.assign(window.location, { reload() {} })
  const around = document.createElement('div') as never
  let root = createRoot(around)
  t.after(() => act(() => root.unmount()))
  // Who the server says is signed in. Undefined means that it can't tell.
  let now: string | null | undefined
  const settle = (start: () => void) => act(async () => {
    start()
    await new Promise((resolve) => setTimeout(resolve, 5))
  })
  const open = async () => {
    now = actor.id
    act(() => root.unmount())
    root = createRoot(around)
    await settle(() => root.render(createElement(MemberGuard, { member: actor.id } as never)))
  }
  const hear = (data: string | null, member: typeof now) => { now = member; return settle(() => channels.at(-1)!.onmessage!({ data })) }
  const leaveAndReturn = async () => {
    heard.pagehide({})
    Object.assign(globalThis, { BroadcastChannel: Channel })
    await settle(() => heard.pageshow({ persisted: true }))
    Reflect.deleteProperty(globalThis, 'BroadcastChannel')
  }

  for (const [name, end, forgotten] of [
    ['another page of the same member', open, false],
    ['the same member in another tab', () => hear(actor.id, actor.id), false],
    ['a page the browser brought back', leaveAndReturn, false],
    ['a check that failed', () => hear(partner, undefined), false],
    // The same member is back before anyone checks, so only the sign-out itself can tell.
    ['signing out here', () => { heard.submit({ target: { getAttribute: () => '/auth/sign-out' } }); return leaveAndReturn() }, true],
    ['signing out in another tab', () => hear(null, actor.id), true],
    ['a check that finds nobody', () => hear(partner, null), true],
    ['another member', () => hear(partner, partner), true],
    ['another member while no signed-in page is open', () => { act(() => root.unmount()); root = createRoot(around); return hear(partner, partner) }, true],
  ] as const) {
    for (const late of [false, true]) {
      const on = page(t, { stored: old })
      on.server.reads = false
      const { fetch } = globalThis
      t.mock.method(globalThis, 'fetch', async (...request: Parameters<typeof fetch>) => {
        if (request[0] !== '/auth/member') return fetch(...request)
        return Response.json({ member: now }, { status: now === undefined ? 503 : 200 })
      })
      await open()
      on.type(on.note, 'Sent')
      await on.submit(on.feedback)
      if (!late) await on.lose()
      on.leave()
      await end()
      if (late) await on.lose()
      await on.back()
      assert.deepEqual([on.note.value, on.messages()], forgotten ? ['Old', [unchecked]] : ['Sent', [lost]], `${name}, ${late ? 'before' : 'after'} the answer`)
      on.leave()
    }
  }
})

for (const choice of ['replaces it', 'uses it'] as const) {
  test(`feedback saved elsewhere is not replaced until the member has seen it, and then ${choice}`, async (t) => {
    const on = page(t, { stored: old })
    on.server.stored = { outcome: 'no_show', note: 'Other tab', version: 'other' }
    on.type(on.note, 'Unsent')
    // The page can learn about the other version first. The edits still started from the old one.
    if (choice === 'uses it') {
      on.show({ outcome: 'no_show', note: 'Other tab' })
      assert.deepEqual([on.note.value, on.messages()], ['Unsent', [different]])
    }
    await on.submit(on.feedback)
    assert.deepEqual([on.note.value, on.outcome.value, on.messages(), on.saved], ['Unsent', 'completed', [newerFeedback], []])
    assert.deepEqual(on.notice(), ['Your saved feedback · Partner didn’t showOther tabUse saved version'])

    if (choice === 'replaces it') {
      await on.submit(on.feedback)
      await on.answer()
      assert.deepEqual([on.messages(), on.notice(), on.server.stored?.note], [['Feedback saved.'], [], 'Unsent'])
    } else {
      Object.assign(on.links()[0], { closest: () => on.feedback })
      Object.assign(on.feedback, { querySelector: () => on.note })
      act(() => { on.links()[0].dispatch('click', { button: 0 }) })
      assert.deepEqual([on.note.value, on.outcome.value, on.messages(), on.notice(), on.saved], ['Other tab', 'no_show', [], [], []])
      on.type(on.note, 'Continued')
      await on.submit(on.feedback)
      await on.answer()
      assert.deepEqual([on.messages(), on.server.stored?.note], [['Feedback saved.'], 'Continued'])
    }
  })
}

test('without scripts, the page has the stored feedback next to a form the browser may have put older text into', () => {
  const html = (outcome: string, note: string) => renderToStaticMarkup(createElement(FeedbackForm, { member: actor.id, id: booking, outcome, note, version: 'v1' }))
    .match(/<noscript>(.*)<\/noscript>/)?.[1].replace(/<[^>]+>/g, '|')
  assert.equal(html('no_show', 'Newest'), '||Your saved feedback when this page loaded · Partner didn’t show||Newest||Use saved version||')
  assert.equal(html('', ''), undefined)
})

test('without scripts, feedback over a newer version comes back with both, and sending it again replaces it', async (t) => {
  const stored = { outcome: 'completed', note: 'Newer', version: 'v9' }
  const saved = setup(t, { scripted: false, feedback: { stored } })
  const form = draft('Older')
  form.set('version', 'v1')
  const rejected = await saveFeedback(null, form)
  assert.deepEqual(rejected, { error: newerFeedback, draft: { outcome: 'completed', note: 'Older', version: 'v9' }, stored })
  assert.deepEqual(saved, [])
  form.set('version', rejected!.draft.version)
  await assert.rejects(saveFeedback(null, form), (redirect: { digest?: string }) => redirect.digest?.split(';')[2] === `/mock/${booking}?done=Feedback%20saved.`)
  assert.deepEqual(saved, [{ outcome: 'completed', note: 'Older' }])
})
