import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { Pool } from 'pg'
import Admin from '../app/admin/page'

// The module object itself, so the mock reaches the page.
const headers = require('next/headers')

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-key',
  DATABASE_URL: 'postgresql://127.0.0.1:1/unused',
})

const actor = { id: '00000000-0000-4000-8000-000000000001', email: 'admin@example.test' }
const report = {
  id: '00000000-0000-4000-8000-000000000002', subject_id: '00000000-0000-4000-8000-000000000003',
  reporter: 'Alex', subject: 'Sam', reason: 'No link.', created_at: new Date('2026-01-02T03:04:00Z'),
}

async function render(t: TestContext, query: Record<string, string | undefined>, rows: object[], suspended: object[] = [], viewer: object = { admin: true }) {
  const session = { access_token: 'test', refresh_token: 'test', expires_at: Date.now() / 1000 + 3600, user: actor }
  const cookies = [{ name: 'sb-127-auth-token', value: JSON.stringify(session) }]
  t.mock.method(headers, 'cookies', async () => ({ getAll: () => cookies, get: () => undefined }))
  t.mock.method(globalThis, 'fetch', async () => Response.json(actor))
  let requested: unknown
  let listed: unknown
  t.mock.method(Pool.prototype, 'query', async (sql: string, values: unknown[] = []) => {
    if (sql.includes('from peermock.members where id')) return { rows: [{ ...actor, approved_at: new Date(), ...viewer }] }
    if (sql.includes('from peermock.reports')) {
      requested = values[0]
      return { rows }
    }
    if (sql.includes('from peermock.members where suspended')) {
      listed = values[0]
      return { rows: suspended }
    }
    return { rows: sql.includes('as mail_failed') ? [{}] : [] }
  })
  const html = renderToStaticMarkup(await Admin({ searchParams: Promise.resolve(query) }))
  return { html: html.slice(html.indexOf('Open reports</h2>')), requested, listed }
}

for (const [name, asked, page, total, links] of [
  ['first page', undefined, 1, 51, [2]],
  ['middle page', '2', 2, 51, [1, 3]],
  ['last page, asked for a later one', '9', 3, 51, [2]],
  ['a single page, asked for an invalid one', '-1', 1, 1, []],
] as const) {
  test(`the admin page shows the report total, time and pages: ${name}`, async (t) => {
    const { html, requested } = await render(t, { reports: asked }, [{ ...report, page, total }])
    assert.equal(requested, asked === '-1' ? 1 : Number(asked ?? 1))
    assert.ok(html.includes(total === 1 ? '<p>1 open report, oldest first.</p>' : `<p>${total} open reports, oldest first.</p>`))
    assert.ok(html.includes('Submitted <time dateTime="2026-01-02T03:04:00.000Z">Fri, Jan 2, 2026'))
    assert.ok(html.includes(`<input type="hidden" name="page" value="${page}"/>`))
    assert.deepEqual([...html.matchAll(/\/admin(?:\?reports=(\d+))?#reports/g)].map(([, number]) => Number(number ?? 1)), links)
    assert.equal(html.includes(`Page ${page} of 3`), total > 1)
  })
}

const suspended = { id: '00000000-0000-4000-8000-000000000004', nickname: 'Robin', company: 'Example Studio', title: 'Engineer', page: 1, total: 1 }
const section = (html: string) => html.slice(html.indexOf('Suspended members</h2>'), html.indexOf('Upcoming sessions</h2>'))

test('the admin page lists suspended members and says that restoring brings no session back', async (t) => {
  const { html } = await render(t, {}, [], [{ ...suspended, linkedin: 'https://www.linkedin.com/in/fictional-robin' }])
  const list = section(html)
  assert.ok(list.includes('<p>1 suspended member, by community name.</p>'))
  assert.ok(list.includes('<p>Restoring access doesn’t bring back sessions or bookings that were canceled. PeerMock doesn’t email the member.</p>'))
  assert.ok(list.includes('<h3>Robin</h3><p>Example Studio · Engineer</p>'))
  assert.ok(list.includes(`<input type="hidden" name="id" value="${suspended.id}"/>`))
  assert.match(list, /<button[^>]* aria-label="Restore access for Robin"[^>]*>Restore access<\/button>/)
  assert.ok(!list.includes('linkedin'))
})

test('the admin page says when nobody is suspended', async (t) => {
  const list = section((await render(t, {}, [])).html)
  assert.ok(list.includes('<p>No suspended members.</p>'))
  assert.ok(!list.includes('<button') && !list.includes('Restoring'))
})

test('paging through suspended members keeps the page of reports, and the other way round', async (t) => {
  const { html, requested, listed } = await render(t, { reports: '2', suspended: '9' },
    [{ ...report, page: 2, total: 51 }], [{ ...suspended, page: 2, total: 51 }])
  assert.deepEqual([requested, listed], [2, 9])
  assert.deepEqual([...html.matchAll(/href="(\/admin[^"]*)"/g)].map(([, href]) => href.replaceAll('&amp;', '&')), [
    '/admin?suspended=2#reports', '/admin?reports=3&suspended=2#reports',
    '/admin?reports=2#suspended', '/admin?reports=2&suspended=3#suspended',
  ])
  assert.ok(section(html).includes('<input type="hidden" name="page" value="2"/><input type="hidden" name="suspended" value="2"/>'))
})

test('a report about a suspended member says so and can only be resolved', async (t) => {
  const { html } = await render(t, {}, [{ ...report, subject_suspended: true, page: 1, total: 1 }])
  assert.ok(html.includes('<p>Sam’s account is suspended.</p>'))
  assert.ok(html.includes('Mark as resolved') && !html.includes('Suspend reported account'))
})

test('only an active admin can open the admin page', async (t) => {
  for (const viewer of [{ admin: false }, { admin: true, suspended: true }, { admin: true, approved_at: null }]) {
    await assert.rejects(render(t, {}, [], [suspended], viewer), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' })
  }
})
