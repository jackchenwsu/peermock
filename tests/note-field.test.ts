import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createElement } from 'react'
import { Pool } from 'pg'
import { renderToStaticMarkup } from 'react-dom/server'
import MockPage from '../app/mock/[id]/page'
import { NoteField } from '../app/note-field'
import { installDom } from './dom'

// React checks for a DOM when it loads, so install one first.
const container = installDom()
const { flushSync } = require('react-dom') as typeof import('react-dom')
const { createRoot } = require('react-dom/client') as typeof import('react-dom/client')

// The module object itself, so the mocked cookies reach the page.
const headers = require('next/headers')

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-key',
  DATABASE_URL: 'postgresql://127.0.0.1:1/unused',
})

// React runs effects after a few turns of the event loop.
async function settle() {
  for (let turn = 0; turn < 10; turn++) await new Promise((resolve) => setImmediate(resolve))
}

async function mount(t: TestContext, saved: string) {
  const root = createRoot(container as never)
  t.after(() => flushSync(() => root.unmount()))
  async function render(saved: string) {
    flushSync(() => root.render(createElement('form', null, createElement(NoteField, { name: 'note', children: saved }))))
    await settle()
  }
  await render(saved)
  const [field] = container.all('textarea')
  const left = () => container.all('p').find((item) => item.attributes.get('class') === 'hint count')!.text
  return {
    render, field, left, form: container.all('form')[0],
    edit(value: string) {
      field.value = value
      flushSync(() => field.dispatch('input'))
      return left()
    },
  }
}

for (const [name, saved, expected] of [
  ['empty', '', '1,200 characters left'],
  ['prefilled', 'Clear plan.', '1,189 characters left'],
  ['one left', 'a'.repeat(1199), '1 character left'],
  ['full', 'a'.repeat(1200), '0 characters left'],
  ['longer than the limit', 'a'.repeat(1201), '0 characters left'],
  // maxLength counts an emoji outside the basic plane as two and a line break as one.
  ['emoji', '👍'.repeat(599), '2 characters left'],
  ['line breaks', 'a\n'.repeat(599), '2 characters left'],
  ['line breaks stored as CRLF', 'a\r\n'.repeat(599), '2 characters left'],
]) {
  test(`counts what maxLength leaves, saved or typed: ${name}`, async (t) => {
    const { left, edit } = await mount(t, saved)
    assert.equal(left(), expected)
    assert.equal(edit('ab'), '1,198 characters left')
    assert.equal(edit(saved), expected)
  })
}

test('follows a newly saved note and a form reset', async (t) => {
  const { render, left, edit, field, form } = await mount(t, '')
  edit('Thanks')
  await render('Thanks!')
  assert.equal(left(), '1,193 characters left')
  edit('Thanks! More')
  // A browser sends the event first and restores the field after it.
  form.dispatch('reset')
  field.value = 'Thanks!'
  await new Promise((resolve) => setTimeout(resolve, 5))
  await settle()
  assert.equal(left(), '1,193 characters left')
})

test('the page describes the note with the guidance and counter, not the report, and submits only the note', async (t) => {
  const actor = { id: '00000000-0000-4000-8000-000000000001', email: 'alex@example.test' }
  const session = { access_token: 'test', refresh_token: 'test', expires_at: Date.now() / 1000 + 3600, user: actor }
  const cookie = { name: 'sb-127-auth-token', value: JSON.stringify(session) }
  t.mock.method(headers, 'cookies', async () => ({ getAll: () => [cookie] }))
  t.mock.method(globalThis, 'fetch', async () => Response.json(actor))
  t.mock.method(Pool.prototype, 'query', async (sql: string) => ({ rows: [sql.includes('from peermock.bookings')
    ? { kind: 'Coding', partner: 'Sam', starts_at: new Date(0), approved_at: new Date(0), note: 'Clear plan.' }
    : { ...actor, approved_at: new Date() }] }))
  // The page renders on the server. With a window, the auth client opens a channel that keeps the test running.
  const { window } = globalThis
  Reflect.deleteProperty(globalThis, 'window')
  const page = await MockPage({ params: Promise.resolve({ id: actor.id }) })
    .finally(() => { globalThis.window = window })
  const [, feedback, report] = renderToStaticMarkup(page).match(/<form.*?<\/form>/g)!
  const guidance = 'Optional: name one thing that went well, give a specific example, and suggest one next step.'
  const [, label, lineId, line, attributes, described, value, countId] = /<label for="([^"]+)">Private feedback for your partner \(optional\)<\/label><p id="([^"]+)" class="hint guidance">([^<]*)<\/p><textarea ([^>]*) aria-describedby="([^"]+)">(.*?)<\/textarea><p id="([^"]+)" class="hint count"><\/p>/.exec(feedback)!
  assert.equal(line, guidance)
  assert.equal(attributes, `id="${label}" name="note.${actor.id}" maxLength="1200"`)
  assert.equal(value, 'Clear plan.')
  // The counter is empty until the browser can keep it current.
  assert.equal(described, `${lineId} ${countId}`)
  assert.equal(new Set([label, lineId, countId]).size, 3)
  assert.ok(!report.includes(guidance) && !report.includes('aria-describedby'))
  assert.ok(!/aria-live|role=/.test(feedback))
  const names = (form: string) => [...form.matchAll(/ name="([^"]+)"/g)].map((match) => match[1])
  assert.deepEqual(names(feedback), ['id', `version.${actor.id}`, `outcome.${actor.id}`, `note.${actor.id}`])
  assert.deepEqual(names(report), ['id', `reason.${actor.id}`])
  assert.ok(report.includes(`<textarea name="reason.${actor.id}" minLength="4" maxLength="600" required=""></textarea>`))
})
