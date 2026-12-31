import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { act, createElement } from 'react'
import { Pool } from 'pg'
import { reportBooking, saveFeedback } from '../app/actions'
import { FeedbackForm } from '../app/feedback-form'
import { PageNotice } from '../app/page-notice'
import { ReportForm } from '../app/report-form'
import { ownField } from '../lib/domain'
import { installDom } from './dom'

// React checks for a DOM when it loads, so install one first.
const container = installDom()
const { flushSync } = require('react-dom') as typeof import('react-dom')
const { createRoot } = require('react-dom/client') as typeof import('react-dom/client')

// The module objects themselves, so the mocks reach the action.
const headers = require('next/headers')
const cache = require('next/cache')

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-key',
  DATABASE_URL: 'postgresql://127.0.0.1:1/unused',
})
// With a window, the auth client opens a channel that keeps the test running.
Reflect.deleteProperty(globalThis, 'BroadcastChannel')

const actor = { id: '00000000-0000-4000-8000-000000000001', email: 'alex@example.test' }
const partner = '00000000-0000-4000-8000-000000000002'
const booking = '00000000-0000-4000-8000-000000000004'
const tooLong = 'feedback must be between 0 and 1200 characters.'

function setup(t: TestContext, { signedIn = true, available = true, ended = true, suspended = false, scripted = true, existing = [] as readonly string[], answer = async () => {} } = {}) {
  const session = { access_token: 'test', refresh_token: 'test', expires_at: Date.now() / 1000 + 3600, user: actor }
  const cookie = { name: 'sb-127-auth-token', value: JSON.stringify(session) }
  t.mock.method(headers, 'cookies', async () => ({ getAll: () => signedIn ? [cookie] : [] }))
  // Next.js adds this header when its scripts send a form. A form posted without them has none.
  t.mock.method(headers, 'headers', async () => new Headers(scripted ? { 'next-action': 'test' } : {}))
  t.mock.method(cache, 'revalidatePath', () => {})
  t.mock.method(globalThis, 'fetch', async () => Response.json(actor))
  const saved: Record<string, unknown>[] = []
  const query = async (sql: string, values: unknown[] = []) => {
    if (sql.includes('insert into')) await answer()
    if (sql.includes('insert into peermock.feedback')) saved.push({ outcome: values[2], note: values[3] })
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
    assert.equal(await saveFeedback(null, draft(note)), null)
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
    assert.deepEqual(rejected.draft, { outcome, note: note.replaceAll('\r\n', '\n') })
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
  flushSync(() => root.render(createElement(FeedbackForm, { member: actor.id, id: booking, outcome: 'completed', note: 'Saved.' })))
  const [form] = container.all('form')
  const [note] = container.all('textarea')
  const [outcome] = container.all('select')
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
      assert.equal(other?.error, scripted ? `You’re signed out. Sign in again in another tab, then ${again} here.` : undefined)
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
      error: 'This page is out of date, so nothing was saved. Copy what you wrote, reload the page and enter it again.', draft: fields,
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
    createElement(FeedbackForm, { key: 'feedback', member: actor.id, id: booking, outcome: '', note: '' }),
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
function page(t: TestContext, { stored = { outcome: '', note: '' } } = {}) {
  const waiting: { resolve: () => void; reject: (error: Error) => void }[] = []
  const saved = setup(t, { answer: () => new Promise<void>((resolve, reject) => waiting.push({ resolve, reject })) })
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
    createElement(FeedbackForm, { key: 'feedback', member, id: booking, ...feedback }),
    createElement(ReportForm, { key: 'report', member, id: booking }),
  ]))
  show()
  // The save takes a few turns of the event loop. Then act finishes everything React has left to do, however long that takes.
  // A fixed delay can end first on a busy computer, because React continues slow work in a later turn.
  const settle = (start: () => void) => act(async () => {
    start()
    for (let turn = 0; turn < 10; turn++) await new Promise((resolve) => setImmediate(resolve))
  })
  return {
    saved, waiting, show,
    get feedback() { return container.all('form')[0] },
    get reporting() { return container.all('form')[1] },
    get note() { return container.all('textarea')[0] },
    get reason() { return container.all('textarea')[1] },
    get outcome() { return container.all('select')[0] },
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
