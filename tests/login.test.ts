import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { Pool } from 'pg'
import { renderToStaticMarkup } from 'react-dom/server'
import { resendCode, sendCode, verifyCode } from '../app/actions'
import Login from '../app/login/page'
import MockPage from '../app/mock/[id]/page'

// The module object itself, so the mocked cookies reach the actions and the page.
const headers = require('next/headers')

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-key',
  DATABASE_URL: 'postgresql://127.0.0.1:1/unused',
})

const email = 'new@example.test'
const invite = 'fictional-invite'

function setup(t: TestContext, { validInvite = true, authStatus = 200 } = {}) {
  const jar = new Map<string, string>()
  t.mock.method(headers, 'cookies', async () => ({
    get: (name: string) => jar.has(name) ? { name, value: jar.get(name) } : undefined,
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) => { jar.set(name, value) },
    delete: (name: string) => { jar.delete(name) },
  }))
  t.mock.method(Pool.prototype, 'query', async () => ({ rowCount: validInvite ? 1 : 0 }))
  const auth = { status: authStatus, requests: [] as { body: Record<string, unknown> }[] }
  t.mock.method(globalThis, 'fetch', async (_url: string | URL, init?: RequestInit) => {
    auth.requests.push({ body: JSON.parse(String(init?.body)) })
    return Response.json(auth.status === 200 ? {} : { msg: 'failed' }, { status: auth.status })
  })
  return { jar, auth }
}

async function destination(action: (form: FormData) => Promise<unknown>, fields: Record<string, string | string[]> = {}) {
  const form = new FormData()
  for (const [name, value] of Object.entries(fields)) for (const one of [value].flat()) form.append(name, one)
  try {
    await action(form)
  } catch (error) {
    const [kind, , url] = String((error as { digest?: string }).digest).split(';')
    if (kind !== 'NEXT_REDIRECT') throw error
    for (const secret of [email, encodeURIComponent(email), invite]) assert.ok(!url.includes(secret))
    return new URL(url, 'http://127.0.0.1')
  }
  assert.fail('Expected a redirect')
}

// Like Next.js, a repeated parameter becomes an array.
function query({ searchParams }: URL) {
  return Object.fromEntries([...searchParams.keys()].map((name) => {
    const values = searchParams.getAll(name)
    return [name, values.length > 1 ? values : values[0]]
  }))
}

const notice = (html: string) => /<p class="notice[^>]*>.*?<\/p>/.exec(html)?.[0]

async function page(url: URL) {
  const html = renderToStaticMarkup(await Login({ searchParams: Promise.resolve(query(url)) }))
  const modes = [...html.matchAll(/<input type="hidden" name="mode" value="([^"]*)"/g)].map((match) => match[1])
  const back = /<a href="([^"]*)">Use a different email<\/a>/.exec(html)?.[1].replaceAll('&amp;', '&')
  return { html, modes, back: back ? new URL(back, url) : undefined }
}

for (const [mode, heading, form] of [
  ['join', 'Join PeerMock', '/login?mode=join'],
  ['login', 'Member sign in', '/login'],
] as const) {
  test(`${mode}: verification, resend and errors all lead back to the original form`, async (t) => {
    const { jar, auth } = setup(t)

    async function assertReturns(url: URL) {
      const verification = await page(url)
      assert.match(verification.html, /Verify your email/)
      assert.deepEqual(verification.modes, [mode, mode])
      assert.equal(verification.back!.pathname + verification.back!.search, form)
      const start = await page(verification.back!)
      assert.ok(start.html.includes(`<h1>${heading}</h1>`))
      assert.equal(start.html.includes('name="invite"'), mode === 'join')
      assert.ok(!start.html.includes(email) && !start.html.includes(invite))
    }

    await assertReturns(await destination(sendCode, { mode, email, invite }))
    const resent = await destination(resendCode, { mode })
    assert.ok(resent.searchParams.has('done'))
    await assertReturns(resent)
    assert.deepEqual(auth.requests.map(({ body }) => body.create_user), [mode === 'join', false])

    await assertReturns(await destination(verifyCode, { mode, code: 'wrong' }))
    for (const status of [429, 500]) {
      auth.status = status
      const failed = await destination(resendCode, { mode })
      assert.ok(failed.searchParams.has('error'))
      await assertReturns(failed)
    }
    auth.status = 403
    await assertReturns(await destination(verifyCode, { mode, code: '123456' }))

    jar.delete('pm_email')
    for (const expired of [await destination(resendCode, { mode }), await destination(verifyCode, { mode, code: '123456' })]) {
      assert.ok((await page(expired)).html.includes(`<h1>${heading}</h1>`))
    }
  })
}

test('an unknown flow falls back to sign-in on every step', async (t) => {
  const { auth } = setup(t)
  for (const mode of ['JOIN', 'admin', '//evil.example', 'join&step=code']) {
    for (const url of [
      await destination(sendCode, { mode, email }), await destination(resendCode, { mode }),
      await destination(verifyCode, { mode, code: 'wrong' }),
    ]) {
      assert.equal(url.origin, 'http://127.0.0.1')
      assert.equal(url.pathname, '/login')
      assert.equal(url.searchParams.has('mode'), false)
    }
    const url = new URL('http://127.0.0.1/login?step=code')
    url.searchParams.set('mode', mode)
    const verification = await page(url)
    assert.deepEqual(verification.modes, ['login', 'login'])
    assert.equal(verification.back!.pathname + verification.back!.search, '/login')
  }
  assert.ok(auth.requests.every(({ body }) => body.create_user === false))
})

test('the join flow still requires a valid invite and ignores one in the URL', async (t) => {
  const { jar, auth } = setup(t, { validInvite: false })
  const url = await destination(sendCode, { mode: 'join', email, invite })
  assert.match(url.searchParams.get('error')!, /invite code is invalid/)
  url.searchParams.set('invite', invite)
  url.searchParams.set('email', email)
  const { html } = await page(url)
  assert.match(html, /Join PeerMock/)
  assert.ok(!html.includes(invite) && !html.includes(email))
  assert.equal(auth.requests.length, 0)
  assert.equal(jar.size, 0)
})

test('only the join form explains where the invite code comes from', async (t) => {
  const { jar } = setup(t)
  const hint = 'Ask your community organizer for an invite code. We’ll email you a separate verification code.'

  const { html } = await page(new URL('http://127.0.0.1/login?mode=join'))
  const input = /<input [^>]*name="invite"[^>]*>/.exec(html)?.[0]
  const id = /aria-describedby="([^"]+)"/.exec(input!)?.[1]
  assert.ok(id)
  assert.equal(html.split(`id="${id}"`).length, 2)
  assert.ok(html.includes(`id="${id}" class="hint">${hint}<`))
  // Inside the label, the hint would become part of the field's name.
  for (const [label] of html.matchAll(/<label>.*?<\/label>/g)) assert.ok(!label.includes(hint))

  jar.set('pm_email', email)
  for (const [path, heading] of [
    ['/login', 'Member sign in'],
    ['/login?step=code', 'Verify your email'],
    ['/login?mode=join&step=code', 'Verify your email'],
  ]) {
    const other = await page(new URL(path, 'http://127.0.0.1'))
    assert.ok(other.html.includes(`<h1>${heading}</h1>`))
    assert.ok(!other.html.includes(hint) && !other.html.includes(id))
  }
})

for (const mode of ['join', 'login'] as const) {
  test(`${mode}: every sign-in message appears after the step that causes it`, async (t) => {
    const { jar, auth } = setup(t, { validInvite: false })
    const start = { mode, email, invite }

    async function shows(action: typeof sendCode, fields: Record<string, string>, message: string, kind = 'error') {
      const { html } = await page(await destination(action, fields))
      const role = kind === 'error' ? 'alert' : 'status'
      assert.equal(notice(html), `<p class="notice ${kind}" role="${role}">${message}</p>`)
    }

    await shows(sendCode, { ...start, email: ' ' }, 'Email must be between 1 and 254 characters.')
    await shows(sendCode, { ...start, email: 'new' }, 'Enter a valid email address.')
    if (mode === 'join') {
      await shows(sendCode, { ...start, invite: ' ' }, 'invite code must be between 1 and 100 characters.')
      await shows(sendCode, start, 'That invite code is invalid. Check it and try again.')
      t.mock.method(Pool.prototype, 'query', async () => ({ rowCount: 1 }))
    }
    auth.status = 500
    await shows(sendCode, start, 'We couldn’t send a verification code. Please try again shortly.')
    await shows(resendCode, { mode }, 'Enter your email address again.')

    jar.set('pm_email', email)
    await shows(resendCode, { mode }, 'We couldn’t send a verification code. Please try again shortly.')
    auth.status = 429
    await shows(resendCode, { mode }, 'Please wait 60 seconds before requesting another code.')
    await shows(verifyCode, { mode, code: '123' }, 'verification code must be between 6 and 10 characters.')
    await shows(verifyCode, { mode, code: 'letters' }, 'Enter the code from your email, or request a new one.')
    auth.status = 403
    await shows(verifyCode, { mode, code: '123456' }, 'That code is invalid or expired. Check it or request a new one.')
    auth.status = 200
    await shows(resendCode, { mode }, 'A new verification code has been requested.', 'success')

    const url = process.env.DATABASE_URL
    t.after(() => { process.env.DATABASE_URL = url })
    process.env.DATABASE_URL = ''
    await shows(sendCode, start, 'Sign-in is not configured yet.')
  })
}

test('the sign-in page shows no message for any other value', async (t) => {
  const { jar } = setup(t)
  const known = encodeURIComponent('Enter a valid email address.')
  for (const path of ['/login', '/login?mode=join', '/login?step=code', '/login?mode=join&step=code']) {
    if (path.includes('step')) jar.set('pm_email', email)
    const { html: plain } = await page(new URL(path, 'http://127.0.0.1'))
    assert.equal(notice(plain), undefined)
    for (const key of ['error', 'done']) {
      for (const value of ['Other text', '', '%20', '%E0%A4%A', '%00', 'emailInvalid', 'constructor', `${known}%20Other`, `${known}&${key}=${known}`, `Other&${key}=text`]) {
        const { html } = await page(new URL(`${path}${path.includes('?') ? '&' : '?'}${key}=${value}`, 'http://127.0.0.1'))
        assert.equal(html, plain, `${key}=${value}`)
      }
    }
  }
})

const session = '00000000-0000-4000-8000-000000000004'
const other = 'https://other.example.test'
// Nothing but the ID of a session page is a target.
const rejected = [
  other, `${other}/mock/${session}`, '//other.example.test', `//other.example.test/mock/${session}`, `/\\other.example.test/${session}`,
  '\\\\other.example.test', `%2F%2Fother.example.test`, `%2Fmock%2F${session}`, `/mock/${session}`, '/admin', '/community?tab=mine', 'javascript:alert(1)',
  '', ' ', session.slice(1), `${session}0`, ` ${session}`, `${session}\n`, `${session}/calendar`, `${session}/../../admin`, `${session}?done=x`, `${session}#x`,
  `${session}@other.example.test`, session.replaceAll('-', '%2D'), session.repeat(500), '__proto__', '%00', '%E0%A4%A',
]

// Answers a correct code with a session, and the member lookup with `member`.
function signsIn(t: TestContext, member?: { approved_at: Date | null; suspended: boolean } | Error) {
  const { jar } = setup(t)
  jar.set('pm_email', email)
  const user = { id: 'user-1', aud: 'authenticated', email, user_metadata: {} }
  const token = [{ alg: 'HS256', typ: 'JWT' }, { sub: user.id, exp: Date.now() / 1000 + 3600, user_metadata: {} }]
    .map((part) => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.') + '.c2ln'
  t.mock.method(globalThis, 'fetch', async () => Response.json({ access_token: token, refresh_token: 'refresh', token_type: 'bearer', expires_in: 3600, user }))
  t.mock.method(Pool.prototype, 'query', async (_sql: string, values: unknown[]) => {
    assert.deepEqual(values, [user.id])
    if (member instanceof Error) throw member
    return { rows: member ? [member] : [] }
  })
  return jar
}
const approved = { approved_at: new Date(), suspended: false }
const path = (url: URL) => url.pathname + url.search

test('a session link leads through sign-in, including every retry, to that session', async (t) => {
  const { jar, auth } = setup(t)
  const opened = await destination(() => MockPage({ params: Promise.resolve({ id: session }) }))
  assert.equal(path(opened), `/login?mock=${session}`)

  async function keeps(url: URL) {
    assert.equal(url.pathname, '/login')
    assert.deepEqual(url.searchParams.getAll('mock'), [session])
    const { html, back } = await page(url)
    const forms = html.match(/<form.*?<\/form>/g)!
    for (const form of forms) assert.ok(form.includes(`<input type="hidden" name="mock" value="${session}"/>`))
    if (back) assert.equal(path(back), `/login?mock=${session}`)
    // Choosing to join leaves the session behind.
    else assert.ok(html.includes('href="/login?mode=join"'))
    return html
  }
  await keeps(opened)
  assert.match(notice(await keeps(await destination(sendCode, { email: 'new', mock: session })))!, /valid email/)
  await keeps(await destination(sendCode, { email, mock: session }))
  assert.match(notice(await keeps(await destination(resendCode, { mock: session })))!, /new verification code/)
  auth.status = 429
  assert.match(notice(await keeps(await destination(resendCode, { mock: session })))!, /60 seconds/)
  auth.status = 403
  assert.match(notice(await keeps(await destination(verifyCode, { code: '123456', mock: session })))!, /invalid or expired/)
  jar.delete('pm_email')
  await keeps(await destination(verifyCode, { code: '123456', mock: session }))

  signsIn(t, approved)
  assert.equal(path(await destination(verifyCode, { code: '123456', mock: session })), `/mock/${session}`)
})

test('signing in without a session, or while joining, leads to the community page', async (t) => {
  for (const fields of [{}, { mode: 'join' }, { mode: 'join', mock: session }] as Record<string, string>[]) {
    signsIn(t, approved)
    assert.equal(path(await destination(verifyCode, { code: '123456', ...fields })), '/community')
  }
})

test('only an active member goes to the session, and a failed lookup does not look like a failed sign-in', async (t) => {
  for (const member of [undefined, { approved_at: null, suspended: false }, { ...approved, suspended: true }, new Error('Database unavailable')]) {
    const jar = signsIn(t, member)
    assert.equal(path(await destination(verifyCode, { code: '123456', mock: session })), '/community')
    assert.ok(!jar.has('pm_email'))
  }
})

test('anything but one session ID is dropped at every step', async (t) => {
  for (const mock of [...rejected, [session, session], [session, other]]) {
    const { auth } = setup(t)
    assert.equal(path(await destination(sendCode, { email, mock })), '/login?step=code')
    auth.status = 403
    for (const url of [await destination(resendCode, { mock }), await destination(verifyCode, { code: '123456', mock })]) {
      assert.equal(url.pathname, '/login')
      assert.ok(!url.searchParams.has('mock'))
    }
    signsIn(t, approved)
    assert.equal(path(await destination(verifyCode, { code: '123456', mock })), '/community')

    for (const start of ['/login', '/login?step=code']) {
      const plain = new URL(start, 'http://127.0.0.1')
      const url = new URL(plain)
      for (const value of [mock].flat()) url.searchParams.append('mock', value)
      assert.equal((await page(url)).html, (await page(plain)).html)
    }
  }
})

test('while signed out, a session link says nothing about whether the session exists', async (t) => {
  setup(t)
  t.mock.method(Pool.prototype, 'query', async () => assert.fail('A signed-out visit must not look anything up'))
  const open = (id: string) => destination(() => MockPage({ params: Promise.resolve({ id }) }))
  for (const id of [session, 'ffffffff-ffff-4fff-bfff-ffffffffffff']) assert.equal(path(await open(id)), `/login?mock=${id}`)
  for (const id of ['unknown', '%2F%2Fother.example.test', `${session}0`]) assert.equal(path(await open(id)), '/login')
})
