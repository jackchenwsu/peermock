import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createElement } from 'react'
import { Pool } from 'pg'
import { saveFeedback } from '../app/actions'
import { FeedbackForm } from '../app/feedback-form'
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
const booking = '00000000-0000-4000-8000-000000000004'
const tooLong = 'feedback must be between 0 and 1200 characters.'

function setup(t: TestContext, { signedIn = true, available = true, ended = true } = {}) {
  const session = { access_token: 'test', refresh_token: 'test', expires_at: Date.now() / 1000 + 3600, user: actor }
  const cookie = { name: 'sb-127-auth-token', value: JSON.stringify(session) }
  t.mock.method(headers, 'cookies', async () => ({ getAll: () => signedIn ? [cookie] : [] }))
  t.mock.method(cache, 'revalidatePath', () => {})
  t.mock.method(globalThis, 'fetch', async () => Response.json(actor))
  const saved: { outcome: unknown; note: unknown }[] = []
  const query = async (sql: string, values: unknown[] = []) => {
    if (sql.includes('insert into peermock.feedback')) saved.push({ outcome: values[2], note: values[3] })
    if (sql.includes('from peermock.bookings')) return { rows: available ? [{ partner: 'sam', ended }] : [] }
    return { rows: [{ ...actor, approved_at: new Date() }] }
  }
  t.mock.method(Pool.prototype, 'query', query)
  t.mock.method(Pool.prototype, 'connect', async () => ({ query, release() {} }))
  return saved
}

function draft(note: string, outcome = 'completed') {
  const form = new FormData()
  for (const [name, value] of Object.entries({ id: booking, outcome, note })) form.set(name, value)
  return form
}

for (const [name, note] of [
  ['one line break', `${'a'.repeat(600)}\r\n${'b'.repeat(599)}`],
  ['many line breaks', 'a\r\n'.repeat(599) + 'bc'],
]) {
  test(`accepts a 1,200-character note as a browser submits it: ${name}`, async (t) => {
    const saved = setup(t)
    await assert.rejects(saveFeedback(null, draft(note)), (error: { digest?: string }) => {
      assert.equal(error.digest?.split(';')[2], `/mock/${booking}?done=Submitted.`)
      return true
    })
    const [{ note: stored }] = saved
    assert.equal(stored, note.replaceAll('\r\n', '\n'))
    assert.equal(String(stored).length, 1200)
  })
}

const full = 'a\r\n'.repeat(599) + 'bc'
for (const [name, options, note, outcome, error] of [
  ['a note over the limit', {}, `${full}d`, 'no_show', tooLong],
  ['no outcome', {}, full, '', 'Choose a session outcome.'],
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
  Object.assign(window, { history: { replaceState: (_state: unknown, _title: string, url: string) => addresses.push(url) } })
  const root = createRoot(container as never)
  t.after(() => flushSync(() => root.unmount()))
  flushSync(() => root.render(createElement(FeedbackForm, { id: booking, outcome: 'completed', note: 'Saved.' })))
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
