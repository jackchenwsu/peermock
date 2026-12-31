import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { NextRequest } from 'next/server'
import { verifyCode } from '../app/actions'
import { GET } from '../app/auth/callback/route'
import { proxy } from '../proxy'

const headers = require('next/headers')

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-key', APP_URL: 'http://127.0.0.1:3000',
})

const key = 'sb-127-auth-token'
const needed = { email: 'alex@example.test', email_verified: true, phone_verified: false }
const extra = { iss: 'https://accounts.google.com', sub: 'google-id', name: 'Alex Example', picture: 'https://example.test/alex.png' }
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
const json = (value: string) => JSON.parse(Buffer.from(value, 'base64url').toString())
const token = (metadata: object, exp = Math.floor(Date.now() / 1000) + 3600) =>
  [{ alg: 'HS256', typ: 'JWT' }, { sub: 'user-1', exp, email: needed.email, user_metadata: metadata }].map(encode).join('.') + '.c2ln'

// Like Supabase Auth, answers the parent of the current refresh token with the current one, and rejects older ones.
function setup(t: TestContext, { on = true, metadata = { ...needed, ...extra } as Record<string, unknown> } = {}) {
  process.env.GOOGLE_SIGN_IN_ENABLED = on ? 'true' : ''
  const jar = new Map<string, string>()
  const auth = { metadata, current: 1, down: false, beforeToken: () => {}, calls: [] as string[] }
  t.mock.method(headers, 'cookies', async () => ({
    get: (name: string) => jar.has(name) ? { name, value: jar.get(name) } : undefined,
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string, options?: { maxAge?: number }) => { if (options?.maxAge === 0) jar.delete(name); else jar.set(name, value) },
    delete: (name: string) => { jar.delete(name) },
  }))
  t.mock.method(globalThis, 'fetch', async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input))
    const body = init.body ? JSON.parse(String(init.body)) : {}
    const method = init.method ?? 'GET'
    auth.calls.push(`${method} ${url.pathname.replace('/auth/v1', '')}`)
    const user = () => ({ id: 'user-1', aud: 'authenticated', email: needed.email, user_metadata: auth.metadata, identities: [{ identity_data: extra }] })
    if (url.pathname.endsWith('/user')) {
      if (method !== 'PUT') return Response.json(user())
      if (auth.down) return Response.json({}, { status: 503 })
      auth.metadata = Object.fromEntries(Object.entries({ ...auth.metadata, ...body.data }).filter(([, value]) => value !== null))
      return Response.json(user())
    }
    if (url.searchParams.get('grant_type') === 'refresh_token') {
      auth.beforeToken()
      const used = Number(body.refresh_token.replace('refresh-', ''))
      if (used < auth.current - 1) return Response.json({ code: 'refresh_token_already_used' }, { status: 400 })
      if (used === auth.current) auth.current++
    }
    const first = url.searchParams.get('grant_type') === 'pkce'
    return Response.json({
      access_token: token(auth.metadata), refresh_token: `refresh-${auth.current}`, token_type: 'bearer', expires_in: 3600, user: user(),
      ...first && { provider_token: 'google-access', provider_refresh_token: 'google-refresh' },
    })
  })
  return { jar, auth }
}

function session(cookies: Iterable<[string, string]>) {
  const value = [...cookies].filter(([name]) => name.startsWith(key) && !name.endsWith('-code-verifier')).sort().map(([, part]) => part).join('')
  return value ? json(value.replace('base64-', '')) : undefined
}

function assertNeededOnly(stored: any) {
  assert.deepEqual(Object.keys(stored).sort(), ['access_token', 'expires_at', 'refresh_token', 'token_type', 'user'])
  assert.deepEqual(Object.keys(stored.user), ['id'])
  if (stored.access_token) assert.deepEqual(json(stored.access_token.split('.')[1]).user_metadata, needed)
}

const expired = { access_token: token(needed, 1), refresh_token: 'refresh-1', expires_at: 1, token_type: 'bearer', user: { id: 'user-1', email: needed.email } }

async function visit(stored: unknown) {
  const response = await proxy(new NextRequest('http://127.0.0.1:3000/community', { headers: { cookie: `${key}=base64-${encode(stored)}` } }))
  const set = response.cookies.getAll().filter(({ value }) => value)
  return set.length ? session(set.map(({ name, value }) => [name, value])) : undefined
}

async function enterCode(jar: Map<string, string>) {
  jar.set('pm_email', needed.email)
  const form = new FormData()
  form.set('code', '123456')
  await assert.rejects(verifyCode(form), (error: { digest?: string }) => String(error.digest).includes('/community'))
}

for (const on of [true, false]) {
  test(`email code sign-in keeps only the needed session fields, switch ${on ? 'on' : 'off'}`, async (t) => {
    const { jar } = setup(t, { on })
    await enterCode(jar)
    assertNeededOnly(session(jar))
    assert.ok(session(jar).access_token)
  })

  test(`a refreshed session keeps only the needed fields, switch ${on ? 'on' : 'off'}`, async (t) => {
    const { auth } = setup(t, { on })
    const stored = await visit(expired)
    assertNeededOnly(stored)
    assert.ok(stored.access_token)
    // One step ahead of the browser, so a parallel request with the earlier token still works.
    assert.equal(stored.refresh_token, 'refresh-2')
    assert.equal(auth.current, 2)
  })
}

test('session cookies are readable only by the server', async (t) => {
  const { jar } = setup(t)
  const { set, ...others } = await headers.cookies()
  const written: [string, boolean][] = []
  t.mock.method(headers, 'cookies', async () => ({ ...others, set(name: string, value: string, options?: { httpOnly?: boolean }) {
    if (name.startsWith('sb-')) written.push([name, options?.httpOnly === true])
    set(name, value, options)
  } }))
  await enterCode(jar)
  const response = await proxy(new NextRequest('http://127.0.0.1:3000/community', { headers: { cookie: `${key}=base64-${encode(expired)}` } }))
  for (const { name, httpOnly } of response.cookies.getAll()) written.push([name, httpOnly === true])
  assert.ok(written.length >= 2)
  assert.deepEqual(written.filter(([, serverOnly]) => !serverOnly), [])
})

test('a sign-in that cannot be trimmed yet stays signed in and finishes on a later request', async (t) => {
  for (const signIn of [enterCode, async (jar: Map<string, string>) => {
    jar.set('pm_google', '{"mode":"login","items":{"google-code-verifier":"\\"verifier\\""}}')
    const response = await GET(new NextRequest('http://127.0.0.1:3000/auth/callback?code=abc'))
    assert.equal(response.headers.get('location'), '/community')
  }]) {
    t.mock.restoreAll()
    const { jar, auth } = setup(t)
    auth.down = true
    await signIn(jar)
    const waiting = session(jar)
    assertNeededOnly(waiting)
    assert.equal(waiting.access_token, '')
    assert.equal(await visit(waiting), undefined)
    auth.down = false
    const stored = await visit(waiting)
    assertNeededOnly(stored)
    assert.ok(stored.access_token)
  }
})

test('a refresh that cannot be trimmed leaves the stored session usable', async (t) => {
  const { auth } = setup(t)
  auth.down = true
  for (let request = 0; request < 3; request++) assert.equal(await visit(expired), undefined)
  assert.equal(auth.current, 2)
  auth.down = false
  assert.ok((await visit(expired)).access_token)
})

test('the final token is checked again before it is stored', async (t) => {
  const { auth } = setup(t)
  let times = 1
  auth.beforeToken = () => { if (times-- > 0) auth.metadata = { ...auth.metadata, ...extra } }
  times = 2
  const stored = await visit(expired)
  assertNeededOnly(stored)
  assert.ok(stored.access_token)
  times = Infinity
  assert.equal(await visit({ ...expired, refresh_token: stored.refresh_token }), undefined)
})

test('a current session needs one lookup and no new cookie', async (t) => {
  const { jar, auth } = setup(t, { on: false, metadata: { ...needed, sub: 'user-1' } })
  await enterCode(jar)
  assert.deepEqual(auth.calls, ['POST /verify'])
  auth.calls.length = 0
  assert.equal(await visit(session(jar)), undefined)
  assert.deepEqual(auth.calls, ['GET /user'])
})
