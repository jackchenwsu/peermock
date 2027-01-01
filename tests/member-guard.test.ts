import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createElement } from 'react'
import { GET } from '../app/auth/member/route'
import { installDom } from './dom'

// React checks for a DOM when it loads, so install one first.
const container = installDom()
const { flushSync } = require('react-dom') as typeof import('react-dom')
const { createRoot } = require('react-dom/client') as typeof import('react-dom/client')
const headers = require('next/headers')

Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-key' })

const alex = '00000000-0000-4000-8000-000000000001'
const sam = '00000000-0000-4000-8000-000000000002'
const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

function setup(t: TestContext) {
  const handlers: Record<string, (event: object) => void> = {}
  const channels: { onmessage?: (event: { data: unknown }) => void; closed?: boolean }[] = []
  const sent: unknown[] = []
  let answer: (response: Response | Promise<Response>) => void = () => {}
  let reloads = 0
  const dataset: Record<string, string> = {}
  Object.assign(document, { documentElement: { dataset }, querySelectorAll: () => container.all('dialog') })
  Object.assign(window, {
    addEventListener: (type: string, listener: (event: object) => void) => { handlers[type] = listener },
    location: { search: '', reload: () => { reloads++ } },
  })
  const { BroadcastChannel } = globalThis
  Object.assign(globalThis, { BroadcastChannel: class {
    closed = false
    constructor() { channels.push(this) }
    postMessage(data: unknown) { sent.push(data) }
    close() { this.closed = true }
  } })
  t.after(() => Object.assign(globalThis, { BroadcastChannel }))
  t.mock.method(globalThis, 'fetch', () => new Promise((resolve) => { answer = resolve }))
  // Each test starts as a newly loaded page would.
  const path = require.resolve('../app/member-guard')
  delete require.cache[path]
  const { MemberGuard, onReturn } = require(path) as typeof import('../app/member-guard')
  const root = createRoot(container as never)
  t.after(() => flushSync(() => root.unmount()))
  return {
    handlers, sent, channels, dataset, onReturn,
    get reloads() { return reloads },
    show: async (member: string) => {
      flushSync(() => root.render(createElement(MemberGuard, { key: member, member } as never, createElement('textarea', { defaultValue: 'Page' }))))
      const first = state()
      await settle()
      return first
    },
    leave: () => { handlers.pagehide({}) },
    comeBack: () => { handlers.pageshow({ persisted: true }) },
    say: async (member: string | null) => { answer(Response.json({ member })); await settle() },
    fail: async () => { answer(new Response(null, { status: 503 })); await settle() },
    hear: async (data: unknown) => { channels.at(-1)!.onmessage!({ data }); await settle() },
  }
}

// What the page has, and whether the member can see and use it.
function state() {
  const page = container.all('div').find((item) => item.attributes.get('class') === 'signed-in')
  if (!page) return 'removed'
  return page.attributes.has('inert') ? 'hidden' : 'shown'
}
const message = () => container.all('p').map((item) => item.text).join()

test('a new page is shown at once, without asking who is signed in', async (t) => {
  const { show, sent } = setup(t)
  assert.equal(await show(alex), 'shown')
  assert.equal(state(), 'shown')
  assert.equal((fetch as unknown as { mock: { callCount(): number } }).mock.callCount(), 0)
  assert.deepEqual(sent, [alex])
})

test('a page is hidden when it is left, and shown again to its member with the text they typed', async (t) => {
  const guard = setup(t)
  await guard.show(alex)
  const [field] = container.all('textarea')
  field.value = 'Typed'
  guard.leave()
  await settle()
  assert.equal(state(), 'hidden')
  assert.ok(guard.channels[0].closed)
  guard.dataset.left = ''
  guard.comeBack()
  await settle()
  assert.deepEqual([state(), message()], ['hidden', 'Checking your account…'])
  await guard.say(alex)
  assert.deepEqual([state(), message(), guard.reloads], ['shown', '', 0])
  assert.ok(!('left' in guard.dataset))
  assert.deepEqual([container.all('textarea')[0] === field, field.value], [true, 'Typed'])
})

for (const [name, member] of [['another member', sam], ['nobody', null]] as const) {
  test(`a page that comes back for ${name} is removed and loaded again`, async (t) => {
    const guard = setup(t)
    await guard.show(alex)
    guard.leave()
    guard.comeBack()
    await settle()
    assert.equal(state(), 'hidden')
    await guard.say(member)
    assert.deepEqual([state(), guard.reloads], ['removed', 1])
  })
}

test('a page stays hidden after a failed check until a later one succeeds', async (t) => {
  const guard = setup(t)
  await guard.show(alex)
  guard.leave()
  guard.comeBack()
  await guard.fail()
  assert.deepEqual([state(), message(), guard.reloads], ['hidden', 'We couldn’t check who is signed in, so this page is hidden. Check your connection and try again.', 0])
  container.all('button').at(-1)!.dispatch('click')
  await settle()
  assert.equal(state(), 'hidden')
  await guard.say(alex)
  assert.equal(state(), 'shown')
})

test('only a page the browser brought back runs onReturn, once its member is confirmed', async (t) => {
  const guard = setup(t)
  const states: string[] = []
  const stop = guard.onReturn(() => { states.push(state()) })
  await guard.show(alex)
  await guard.hear(null)
  await guard.say(alex)
  assert.deepEqual(states, [])
  guard.leave()
  guard.comeBack()
  await guard.fail()
  assert.deepEqual(states, [])
  container.all('button').at(-1)!.dispatch('click')
  await guard.say(alex)
  assert.equal(states.length, 1)
  stop()
  guard.leave()
  guard.comeBack()
  await guard.say(alex)
  guard.leave()
  guard.comeBack()
  await guard.say(sam)
  assert.equal(states.length, 1)
})

test('an answer from before the page was left is not used', async (t) => {
  const guard = setup(t)
  await guard.show(alex)
  await guard.hear(sam)
  guard.leave()
  await guard.say(alex)
  assert.equal(state(), 'hidden')
})

test('an earlier page that the app still has is checked before it is shown', async (t) => {
  const guard = setup(t)
  await guard.show(alex)
  assert.equal(await guard.show(sam), 'hidden')
  await guard.say(sam)
  assert.equal(state(), 'shown')
  assert.equal(await guard.show(alex), 'hidden')
  await guard.say(sam)
  assert.deepEqual([state(), guard.reloads], ['removed', 1])
})

test('a page open in another tab follows the account', async (t) => {
  const guard = setup(t)
  await guard.show(alex)
  await guard.hear(alex)
  assert.equal(state(), 'shown')
  await guard.hear(null)
  assert.equal(state(), 'hidden')
  await guard.say(null)
  assert.deepEqual([state(), message(), guard.reloads], ['hidden', 'You’re signed out, so this page is hidden. Sign in again in another tab to continue here.', 0])
  await guard.hear(alex)
  await guard.say(alex)
  assert.equal(state(), 'shown')
  await guard.hear(sam)
  await guard.say(sam)
  assert.deepEqual([state(), guard.reloads], ['removed', 1])
  await guard.hear(sam)
  assert.equal(state(), 'removed')
})

test('other tabs hear about signing out once the page is left', async (t) => {
  const guard = setup(t)
  await guard.show(alex)
  const submit = (action: string) => guard.handlers.submit({ target: { getAttribute: () => action } })
  submit('/auth/sign-out')
  assert.deepEqual(guard.sent, [alex])
  guard.leave()
  assert.deepEqual(guard.sent, [alex, null])
})

for (const [name, cookie, answer, status, member] of [
  ['the member', true, () => Response.json({ id: alex }), 200, alex],
  ['nobody without a session', false, () => assert.fail('Expected no request'), 200, null],
  ['nobody after the session ended', true, () => Response.json({ code: 'session_not_found' }, { status: 403 }), 200, null],
  ['a failed check, not nobody, while the session cannot be verified', true, () => new Response(null, { status: 503 }), 503, null],
  ['a failed check, not nobody, while requests are limited', true, () => Response.json({}, { status: 429 }), 503, null],
] as const) {
  test(`the server reports ${name}`, async (t) => {
    const value = JSON.stringify({ access_token: 'test', refresh_token: 'test', expires_at: Date.now() / 1000 + 3600, user: { id: alex } })
    t.mock.method(headers, 'cookies', async () => ({ getAll: () => cookie ? [{ name: 'sb-127-auth-token', value }] : [] }))
    t.mock.method(globalThis, 'fetch', async () => answer())
    // With a window, the auth client opens a channel that keeps the test running.
    const { BroadcastChannel } = globalThis
    Reflect.deleteProperty(globalThis, 'BroadcastChannel')
    t.after(() => Object.assign(globalThis, { BroadcastChannel }))
    const response = await GET()
    assert.deepEqual([response.status, await response.json(), response.headers.get('cache-control')], [status, { member }, 'private, no-store'])
  })
}
