import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server'
import { NextRequest } from 'next/server'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { POST } from '../app/auth/sign-out/route'
import Login from '../app/login/page'
import { Frame } from '../app/ui'
import { signedOutHere } from '../lib/login-messages'
import { config } from '../proxy'

const headers = require('next/headers')

Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-key' })

const key = 'sb-127-auth-token'
const now = Math.floor(Date.now() / 1000)
const others = [`${key}-code-verifier`, `${key}-flows-code-verifier`, `${key}-flow-abc-code-verifier`, `${key}-flow-abc-code-verifier.0`, 'pm_email', 'pm_invite', 'pm_new_invite', 'pm_google']

type Answer = (path: string, init: RequestInit) => Response | Promise<Response>

const failure = (status: number, code: string) => () => Response.json({ code }, { status })
const unreachable = () => { throw new TypeError('fetch failed') }
const silent: Answer = (_path, { signal }) => new Promise((_resolve, reject) => { signal!.addEventListener('abort', () => reject(signal!.reason)) })
const working: Answer = (path) => path.startsWith('/token')
  ? Response.json({ access_token: 'renewed', refresh_token: 'refresh-2' })
  : new Response(null, { status: 204 })

function setup(t: TestContext, answer: Answer, session?: { expires_at: number }) {
  const jar = new Map<string, string>([['unrelated', 'kept'], ...others.map((name): [string, string] => [name, 'value'])])
  if (session) {
    const value = `base64-${Buffer.from(JSON.stringify({ access_token: 'current', refresh_token: 'refresh-1', ...session })).toString('base64url')}`
    jar.set(`${key}.0`, value.slice(0, 40))
    jar.set(`${key}.1`, value.slice(40))
  }
  const removed = new Map<string, Record<string, unknown>>()
  t.mock.method(headers, 'cookies', async () => ({
    get: (name: string) => jar.has(name) ? { name, value: jar.get(name) } : undefined,
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string, options: Record<string, unknown>) => {
      assert.deepEqual([value, options.maxAge], ['', 0], 'Signing out must only remove cookies')
      jar.delete(name)
      removed.set(name, options)
    },
  }))
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input)
    const path = url.pathname.replace('/auth/v1', '') + url.search
    calls.push(`${path} ${new Headers(init.headers).get('authorization') ?? ''}`.trim())
    return answer(path, init)
  })
  return { jar, calls, removed }
}

const signOut = (from: Record<string, string> = { 'sec-fetch-site': 'same-origin' }) =>
  POST(new NextRequest('http://127.0.0.1:3000/auth/sign-out', { method: 'POST', headers: from }))

const current = { expires_at: now + 3600 }
const expired = { expires_at: now - 60 }
const logout = '/logout?scope=global Bearer current'
const refresh = '/token?grant_type=refresh_token'

for (const [name, answer, session, confirmed, calls] of [
  ['a normal sign-out', working, current, true, [logout]],
  ['an expired session that can be renewed', working, expired, true, [refresh, '/logout?scope=global Bearer renewed']],
  ['no session', unreachable, undefined, true, []],
  ['a session that already ended', failure(403, 'session_not_found'), current, true, [logout]],
  ['an expired session that already ended', failure(400, 'refresh_token_not_found'), expired, true, [refresh]],
  ['a service error', failure(503, 'unavailable'), current, false, [logout]],
  ['a service error without JSON', () => new Response('Bad gateway', { status: 502 }), current, false, [logout]],
  ['a refused request', failure(401, 'no_authorization'), current, false, [logout]],
  ['an unreachable service', unreachable, current, false, [logout]],
  ['no answer', silent, current, false, [logout]],
  ['an expired session whose refresh fails', failure(500, 'unexpected_failure'), expired, false, [refresh]],
  ['an expired session with an unreachable service', unreachable, expired, false, [refresh]],
  ['an expired session with no answer', silent, expired, false, [refresh]],
] as [string, Answer, typeof current | undefined, boolean, string[]][]) {
  test(`${name}: this browser is signed out${confirmed ? '' : ' and other devices are mentioned'}`, async (t) => {
    const { jar, calls: made } = setup(t, answer, session)
    t.mock.method(AbortSignal, 'timeout', (delay: number) => {
      assert.ok(delay <= 5_000)
      // Referenced, so the test does not end before the shortened deadline.
      const controller = new AbortController()
      setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), 20)
      return controller.signal
    })
    const response = await signOut()
    assert.deepEqual([...jar.keys()], ['unrelated'])
    assert.deepEqual(made, calls)
    assert.equal(response.status, 303)
    const location = new URL(response.headers.get('location')!, 'http://127.0.0.1:3000')
    assert.equal(location.pathname, confirmed ? '/' : '/login')
    assert.equal(location.searchParams.get('error'), confirmed ? null : signedOutHere)
  })
}

test('cookies are removed with the attributes they were set with', async (t) => {
  const { removed } = setup(t, working, current)
  const env = process.env as Record<string, string | undefined>
  const before = env.NODE_ENV
  t.after(() => { if (before === undefined) delete env.NODE_ENV; else env.NODE_ENV = before })
  env.NODE_ENV = 'production'
  await signOut()
  for (const [name, options] of removed) {
    assert.equal(options.path, '/')
    assert.equal(Boolean(options.secure), name.startsWith('pm_'), name)
  }
})

test('only a form on this site can sign a member out', async (t) => {
  const { jar, calls } = setup(t, working, current)
  const before = jar.size
  for (const from of [
    { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' },
    { host: '127.0.0.1:3000', origin: 'https://other.example.test' }, { host: '127.0.0.1:3000', origin: 'null' },
  ] as Record<string, string>[]) assert.equal((await signOut(from)).status, 403)
  assert.equal(jar.size, before)
  assert.deepEqual(calls, [])
  assert.equal((await signOut({ host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000' })).status, 303)
})

test('the sign-out button is a plain form', () => {
  const html = renderToStaticMarkup(createElement(Frame, { signedIn: 'member', children: 'Page' }))
  assert.match(html, /<form action="\/auth\/sign-out" method="post"><button[^>]*>Sign out<\/button><\/form>/)
})

test('proxy refreshes the session for pages, but not while signing out or for a link prefetch', () => {
  const refreshes = (url: string, headers = {}) => unstable_doesMiddlewareMatch({ config, nextConfig: {}, url, headers })
  assert.ok(refreshes('/community'))
  assert.ok(!refreshes('/auth/sign-out'))
  assert.ok(!refreshes('/community', { 'next-router-prefetch': '1' }))
})

test('the sign-in page shows the message only while this browser has no session', async (t) => {
  const show = async () => renderToStaticMarkup(await Login({ searchParams: Promise.resolve({ error: signedOutHere }) }))
  setup(t, working)
  assert.ok((await show()).includes(signedOutHere))
  t.mock.restoreAll()
  setup(t, working, current)
  assert.ok(!(await show()).includes('signed out'))
})
