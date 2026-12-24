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

async function render(t: TestContext, reports: string | undefined, rows: object[]) {
  const session = { access_token: 'test', refresh_token: 'test', expires_at: Date.now() / 1000 + 3600, user: actor }
  const cookies = [{ name: 'sb-127-auth-token', value: JSON.stringify(session) }]
  t.mock.method(headers, 'cookies', async () => ({ getAll: () => cookies, get: () => undefined }))
  t.mock.method(globalThis, 'fetch', async () => Response.json(actor))
  let requested: unknown
  t.mock.method(Pool.prototype, 'query', async (sql: string, values: unknown[] = []) => {
    if (sql.includes('from peermock.members where id')) return { rows: [{ ...actor, admin: true, approved_at: new Date() }] }
    if (sql.includes('from peermock.reports')) {
      requested = values[0]
      return { rows }
    }
    return { rows: sql.includes('as mail_failed') ? [{}] : [] }
  })
  const html = renderToStaticMarkup(await Admin({ searchParams: Promise.resolve({ reports }) }))
  return { html: html.slice(html.indexOf('Open reports</h2>')), requested }
}

for (const [name, asked, page, total, links] of [
  ['first page', undefined, 1, 51, [2]],
  ['middle page', '2', 2, 51, [1, 3]],
  ['last page, asked for a later one', '9', 3, 51, [2]],
  ['a single page, asked for an invalid one', '-1', 1, 1, []],
] as const) {
  test(`the admin page shows the report total, time and pages: ${name}`, async (t) => {
    const { html, requested } = await render(t, asked, [{ ...report, page, total }])
    assert.equal(requested, asked === '-1' ? 1 : Number(asked ?? 1))
    assert.ok(html.includes(total === 1 ? '<p>1 open report, oldest first.</p>' : `<p>${total} open reports, oldest first.</p>`))
    assert.ok(html.includes('Submitted <time dateTime="2026-01-02T03:04:00.000Z">Fri, Jan 2, 2026'))
    assert.ok(html.includes(`<input type="hidden" name="page" value="${page}"/>`))
    assert.deepEqual([...html.matchAll(/reports=(\d+)#reports/g)].map(([, number]) => Number(number)), links)
    assert.equal(html.includes(`Page ${page} of 3`), total > 1)
  })
}
