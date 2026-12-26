import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { NextRequest } from 'next/server'
import { Pool } from 'pg'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { continueWithGoogle } from '../app/actions'
import { GET } from '../app/auth/callback/route'
import Login from '../app/login/page'
import { inviteFor } from '../lib/domain'
import { googleProblemPath, googleProblems, inAppBrowser, type GoogleProblem } from '../lib/google'
import { proxy } from '../proxy'

// The module object itself, so the mocked cookies reach the action, the page and the route.
const headers = require('next/headers')

const site = 'http://127.0.0.1:3000'
Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-key', APP_URL: site,
})

const google = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=test'
const profile = { email: 'alex@example.test', email_verified: true, sub: 'google-id', name: 'Alex Example', picture: 'https://example.test/alex.png' }
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

type Call = { url: URL; body?: any }

function setup(t: TestContext, { on = true, reply }: { on?: boolean; reply?: (call: Call) => Response | undefined } = {}) {
  process.env.GOOGLE_SIGN_IN_ENABLED = on ? 'true' : ''
  const jar = new Map<string, string>()
  const calls: Call[] = []
  let metadata: Record<string, unknown> = { ...profile }
  t.mock.method(headers, 'headers', async () => new Headers({ 'user-agent': 'test' }))
  t.mock.method(headers, 'cookies', async () => ({
    get: (name: string) => jar.has(name) ? { name, value: jar.get(name) } : undefined,
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string, options?: { maxAge?: number }) => { if (options?.maxAge === 0) jar.delete(name); else jar.set(name, value) },
    delete: (name: string) => { jar.delete(name) },
  }))
  t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
    const call: Call = { url: new URL(String(input)), body: init?.body ? JSON.parse(String(init.body)) : undefined }
    calls.push(call)
    const other = reply?.(call)
    if (other) return other
    const user = () => ({ id: 'user-1', aud: 'authenticated', email: profile.email, user_metadata: metadata, identities: [{ identity_data: profile }] })
    if (call.url.pathname.endsWith('/authorize')) return new Response(null, { status: 302, headers: { location: google } })
    if (call.url.pathname.endsWith('/user')) {
      if (call.body) metadata = Object.fromEntries(Object.entries({ ...metadata, ...call.body.data }).filter(([, value]) => value !== null))
      return Response.json(user())
    }
    const expires_at = Math.floor(Date.now() / 1000) + 3600
    const first = call.url.searchParams.get('grant_type') === 'pkce'
    return Response.json({
      access_token: [{ alg: 'HS256', typ: 'JWT' }, { sub: 'user-1', exp: expires_at, user_metadata: metadata }].map(encode).join('.') + '.c2ln',
      refresh_token: 'site-refresh', token_type: 'bearer', expires_in: 3600, expires_at, user: user(),
      ...first && { provider_token: 'google-access', provider_refresh_token: 'google-refresh' },
    })
  })
  return { jar, calls }
}

async function start(fields: Record<string, string> = {}) {
  const form = new FormData()
  for (const [name, value] of Object.entries(fields)) form.set(name, value)
  try {
    await continueWithGoogle(form)
  } catch (error) {
    const [kind, , url] = String((error as { digest?: string }).digest).split(';')
    if (kind !== 'NEXT_REDIRECT') throw error
    return url
  }
  assert.fail('Expected a redirect')
}

async function callback(query: string) {
  const response = await GET(new NextRequest(`https://other.example.test/auth/callback?${query}`, { headers: { 'x-forwarded-host': 'other.example.test' } }))
  assert.equal(response.status, 303)
  assert.match(response.headers.get('cache-control')!, /no-store/)
  const location = response.headers.get('location')!
  assert.match(location, /^\/(community|mock\/[-0-9a-f]{36}|login\?.*#)$/)
  return new URL(location.replace(/#$/, ''), site)
}

function assertProblem(url: URL, problem: keyof typeof googleProblems, mode: string | null = null) {
  assert.equal(url.pathname, '/login')
  assert.equal(url.searchParams.get('mode'), mode)
  assert.equal(url.searchParams.get('error'), googleProblems[problem])
}

const login = async (query = {}) => renderToStaticMarkup(await Login({ searchParams: Promise.resolve(query) }))

test('the button appears on both forms only when the switch is on', async (t) => {
  setup(t)
  assert.match(await login(), /Continue with Google/)
  assert.match(await login({ mode: 'join' }), /name="mode" value="join"[^]*Continue with Google[^]*invite code after you sign in/)
  for (const value of ['', 'false', '1']) {
    process.env.GOOGLE_SIGN_IN_ENABLED = value
    assert.doesNotMatch(await login(), /Google/)
  }
})

test('with the switch off, starting and returning do not contact Supabase', async (t) => {
  const { jar, calls } = setup(t, { on: false })
  jar.set('pm_google', '{"mode":"login","items":{}}')
  assertProblem(new URL(await start({ mode: 'join' }), site), 'off', 'join')
  assertProblem(await callback('code=abc'), 'off')
  assert.equal(calls.length, 0)
  assert.ok(!jar.has('pm_google'))
})

test('starting asks for no extra scope and returns to this site', async (t) => {
  const { jar, calls } = setup(t)
  for (const [mode, target] of [['login', `${site}/auth/callback`], ['join', `${site}/auth/callback?mode=join`]]) {
    assert.equal(await start({ mode, next: 'https://other.example.test' }), google)
    const { searchParams } = calls.at(-1)!.url
    assert.equal(searchParams.get('provider'), 'google')
    assert.equal(searchParams.get('scopes'), null)
    assert.equal(searchParams.get('redirect_to'), target)
    assert.equal(searchParams.get('code_challenge_method'), 's256')
    assert.equal(JSON.parse(jar.get('pm_google')!).mode, mode)
  }
})

test('starting explains a disabled provider or an outage', async (t) => {
  let down = false
  const { jar } = setup(t, { reply: () => { if (down) throw new TypeError('fetch failed'); return Response.json({ msg: 'disabled' }, { status: 400 }) } })
  for (down of [false, true]) {
    assertProblem(new URL(await start({ mode: 'join' }), site), 'unreachable', 'join')
    assert.ok(!jar.has('pm_google'))
  }
})

test('the callback signs in and keeps no Google token, name or picture', async (t) => {
  const { jar, calls } = setup(t)
  await start({ mode: 'join' })
  const verifier = Object.values(JSON.parse(jar.get('pm_google')!).items)[0]
  jar.set('pm_email', profile.email)
  assert.equal((await callback('code=abc&mode=join&next=https://other.example.test')).href, `${site}/community`)
  assert.equal(calls.find(({ url }) => url.searchParams.get('grant_type') === 'pkce')!.body.code_verifier, JSON.parse(String(verifier)))
  assert.ok([...jar.keys()].some((name) => name.startsWith('sb-')))
  assert.ok(!jar.has('pm_google') && !jar.has('pm_email'))
  const session = JSON.parse(Buffer.from([...jar].filter(([name]) => name.startsWith('sb-')).map(([, value]) => value).join('').replace('base64-', ''), 'base64url').toString())
  const kept = JSON.stringify(session) + Buffer.from(session.access_token.split('.')[1], 'base64url')
  assert.equal(session.refresh_token, 'site-refresh')
  for (const value of ['google-access', 'google-refresh', 'google-id', 'Alex Example', 'alex.png']) assert.ok(!kept.includes(value), value)
})

test('each failed return keeps the form, says why and leaves the session alone', async (t) => {
  let answer: (() => Response) | undefined
  const { jar } = setup(t, { reply: ({ url }) => url.pathname.endsWith('/authorize') ? undefined : answer?.() })
  const reused = () => Response.json({ code: 'flow_state_not_found', msg: 'private-text' }, { status: 404 })
  const down = () => { throw new TypeError('private-text') }
  for (const [query, problem, reply, started = true] of [
    ['error=access_denied&error_description=private-text', 'canceled'],
    ['error=server_error&error_code=unexpected_failure&error_description=private-text', 'failed'],
    ['error=access_denied&error_code=provider_email_needs_verification', 'unverified'],
    ['', 'failed'],
    ['code=abc', 'failed', undefined, false],
    ['code=abc', 'failed', reused],
    ['code=abc', 'unreachable', down],
  ] as [string, keyof typeof googleProblems, (() => Response)?, boolean?][]) {
    for (const mode of [null, 'join']) {
      jar.clear()
      if (started) await start({ mode: mode ?? 'login' })
      jar.set('sb-existing', 'kept')
      answer = reply
      const url = await callback(query + (mode ? `&mode=${mode}` : ''))
      assertProblem(url, problem, mode)
      assert.ok(!url.href.includes('private-text'))
      assert.deepEqual([...jar.keys()], ['sb-existing'])
      assert.match(await login(Object.fromEntries(url.searchParams)), /name="email"/)
    }
  }
})

test('the sign-in page shows every Google message and nothing for other values', async (t) => {
  setup(t)
  const shown = async (url: URL) => /<p class="notice[^>]*>.*?<\/p>/.exec(await login(Object.fromEntries(url.searchParams)))?.[0]
  for (const on of [true, false]) {
    process.env.GOOGLE_SIGN_IN_ENABLED = on ? 'true' : ''
    for (const mode of ['login', 'join'] as const) {
      for (const problem of Object.keys(googleProblems) as GoogleProblem[]) {
        const url = new URL(googleProblemPath(mode, problem), site)
        assert.equal(await shown(url), renderToStaticMarkup(createElement('p', { className: 'notice error', role: 'alert' }, googleProblems[problem])))
        for (const other of [problem, `${googleProblems[problem]} Other`]) {
          url.searchParams.set('error', other)
          assert.equal(await shown(url), undefined)
        }
      }
    }
  }
})

test('an account with no email address is not signed in', async (t) => {
  const { jar } = setup(t, { reply: ({ url }) => url.searchParams.get('grant_type') === 'pkce'
    ? Response.json({ access_token: 'a.e30.c2ln', refresh_token: 'site-refresh', token_type: 'bearer', expires_in: 3600, user: { id: 'user-2', email: '', user_metadata: {} } })
    : undefined })
  await start({ mode: 'join' })
  jar.set('sb-existing', 'kept')
  assertProblem(await callback('code=abc&mode=join'), 'separate', 'join')
  assert.deepEqual([...jar.keys()], ['sb-existing'])
})

test('a sign-in Supabase no longer recognizes returns from the home page to the right form', async (t) => {
  setup(t)
  const visit = (path: string) => proxy(new NextRequest(`https://other.example.test${path}`, { headers: { cookie: `pm_google=${encodeURIComponent('{"mode":"join","items":{}}')}` } }))
  const url = new URL((await visit('/?error=invalid_request&error_code=bad_oauth_state&error_description=private-text')).headers.get('location')!)
  assert.equal(url.origin, site)
  assertProblem(url, 'failed', 'join')
  assert.equal((await visit('/')).headers.get('location'), null)
  process.env.GOOGLE_SIGN_IN_ENABLED = ''
  assert.equal((await visit('/?error=x')).headers.get('location'), null)
})

test('an invite entered for one address does not cover another account', () => {
  const cookie = JSON.stringify({ email: 'new@example.test', digest: 'digest' })
  assert.equal(inviteFor(cookie, 'New@example.test'), 'digest')
  for (const [value, email] of [[cookie, 'other@example.test'], [cookie, undefined], [undefined, 'new@example.test'], ['null', 'new@example.test'], ['{', 'new@example.test'], ['{}', undefined]]) {
    assert.equal(inviteFor(value, email), undefined)
  }
})

test('the in-app hint covers common apps, not normal browsers, and keeps the button', async (t) => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)'
  const android = (extra: string) => `Mozilla/5.0 (Linux; Android 15; Pixel 9${extra}) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36`
  for (const agent of [`${iphone} Mobile/15E148`, `${iphone} Mobile/15E148 Safari/604.1 Line/15.0`, `${iphone} Mobile/15E148 Instagram 350.0`, `${iphone} Mobile/15E148 MicroMessenger/8.0`, android('; wv')]) assert.ok(inAppBrowser(agent), agent)
  for (const agent of ['', `${iphone} Version/18.0 Mobile/15E148 Safari/604.1`, `${iphone} CriOS/140.0 Mobile/15E148 Safari/604.1`, android('')]) assert.ok(!inAppBrowser(agent), agent)
  setup(t)
  assert.doesNotMatch(await login(), /normal browser/)
  t.mock.method(headers, 'headers', async () => new Headers({ 'user-agent': android('; wv') }))
  assert.match(await login(), /normal browser[^]*<button[^>]*google-app[^]*Continue with Google/)
})

const session = '00000000-0000-4000-8000-000000000004'

function membership(t: TestContext, member?: { approved_at: Date | null; suspended: boolean }) {
  process.env.DATABASE_URL = 'postgresql://127.0.0.1:1/unused'
  t.mock.method(Pool.prototype, 'query', async () => ({ rows: member ? [member] : [] }))
}
const approved = { approved_at: new Date(), suspended: false }

test('Google sign-in returns a member to the session, also after each kind of failed attempt', async (t) => {
  let answer: (() => Response) | undefined
  const { jar, calls } = setup(t, { reply: ({ url }) => url.pathname.endsWith('/authorize') ? undefined : answer?.() })
  membership(t, approved)
  const down = () => { throw new TypeError('private-text') }
  for (const [query, problem, reply] of [
    ['error=access_denied', 'canceled'],
    ['error=server_error&error_code=unexpected_failure', 'failed'],
    ['error=access_denied&error_code=provider_email_needs_verification', 'unverified'],
    ['code=abc', 'failed', () => Response.json({ code: 'flow_state_expired', msg: 'private-text' }, { status: 403 })],
    ['code=abc', 'unreachable', down],
  ] as [string, GoogleProblem, (() => Response)?][]) {
    jar.clear()
    await start({ mock: session })
    // The address Supabase has to allow does not change.
    assert.equal(calls.at(-1)!.url.searchParams.get('redirect_to'), `${site}/auth/callback`)
    answer = reply
    const url = await callback(query)
    assertProblem(url, problem)
    assert.equal(url.searchParams.get('mock'), session)
    const forms = (await login(Object.fromEntries(url.searchParams))).match(/<form.*?<\/form>/g)!
    assert.equal(forms.length, 2)
    for (const form of forms) assert.ok(form.includes(`name="mock" value="${session}"`))
    answer = undefined
    await start({ mock: url.searchParams.get('mock')! })
    assert.equal((await callback('code=abc')).href, `${site}/mock/${session}`)
  }
})

test('a Google sign-in that cannot start keeps the session', async (t) => {
  setup(t, { reply: () => Response.json({ msg: 'disabled' }, { status: 400 }) })
  const unreachable = new URL(await start({ mock: session }), site)
  assertProblem(unreachable, 'unreachable')
  process.env.GOOGLE_SIGN_IN_ENABLED = ''
  const off = new URL(await start({ mock: session }), site)
  assertProblem(off, 'off')
  for (const url of [unreachable, off]) assert.equal(url.searchParams.get('mock'), session)
})

test('a Google sign-in Supabase no longer recognizes keeps the session', async (t) => {
  const { jar } = setup(t)
  await start({ mock: session })
  const visit = await proxy(new NextRequest(`${site}/?error=invalid_request&error_code=bad_oauth_state`, { headers: { cookie: `pm_google=${encodeURIComponent(jar.get('pm_google')!)}` } }))
  const url = new URL(visit.headers.get('location')!)
  assertProblem(url, 'failed')
  assert.equal(url.searchParams.get('mock'), session)
})

test('a later Google sign-in without a session does not use the one from an abandoned attempt', async (t) => {
  const { jar } = setup(t)
  membership(t, approved)
  await start({ mock: session })
  await start()
  assert.ok(!jar.get('pm_google')!.includes(session))
  assert.equal((await callback('code=abc')).pathname, '/community')
})

test('Google sign-in leads an applicant, a suspended member or someone joining to the community page', async (t) => {
  setup(t)
  for (const [member, mode] of [[undefined], [{ approved_at: null, suspended: false }], [{ ...approved, suspended: true }], [approved, 'join']] as const) {
    membership(t, member)
    await start({ mode: mode ?? 'login', mock: session })
    assert.equal((await callback('code=abc')).pathname, '/community')
  }
})

test('the Google callback checks the stored session again and ignores one in its address', async (t) => {
  const { jar } = setup(t)
  membership(t, approved)
  for (const value of ['https://other.example.test', '//other.example.test', `/mock/${session}`, `${session}/calendar`, [session], { id: session }, null, session.repeat(500)]) {
    for (const query of ['code=abc', 'error=access_denied']) {
      await start()
      jar.set('pm_google', JSON.stringify({ ...JSON.parse(jar.get('pm_google')!), session: value }))
      const url = await callback(`${query}&mock=${session}`)
      assert.equal(url.pathname, query === 'code=abc' ? '/community' : '/login')
      assert.ok(!url.searchParams.has('mock'))
    }
  }
})
