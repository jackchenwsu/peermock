import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { Pool } from 'pg'
import { renderToStaticMarkup } from 'react-dom/server'
import { resendCode, sendCode, verifyCode } from '../app/actions'
import Login from '../app/login/page'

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

async function destination(action: (form: FormData) => Promise<unknown>, fields: Record<string, string> = {}) {
  const form = new FormData()
  for (const [name, value] of Object.entries(fields)) form.set(name, value)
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

async function page(url: URL) {
  const html = renderToStaticMarkup(await Login({ searchParams: Promise.resolve(Object.fromEntries(url.searchParams)) }))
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
    assert.ok(!other.html.includes(hint) && !other.html.includes('aria-describedby'))
  }
})
