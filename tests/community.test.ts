import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { Pool } from 'pg'
import { renderToStaticMarkup } from 'react-dom/server'
import Community from '../app/community/page'
import type { Kind } from '../lib/domain'

// The module object itself, so the mocked cookies reach the page.
const headers = require('next/headers')

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-key',
  DATABASE_URL: 'postgresql://127.0.0.1:1/unused',
})

const actor = { id: '00000000-0000-4000-8000-000000000001', email: 'alex@example.test' }
const publishOne = '<a class="button" href="/community?tab=publish">Publish one</a>'
const showAll = '<a class="button secondary" href="/community?kind=all">Show all sessions</a>'

async function render(t: TestContext, { kind, preferences = [], open = [] }: {
  kind?: string; preferences?: Kind[]; open?: Kind[]
}) {
  const session = { access_token: 'test', refresh_token: 'test', expires_at: Date.now() / 1000 + 3600, user: actor }
  const cookie = { name: 'sb-127-auth-token', value: JSON.stringify(session) }
  t.mock.method(headers, 'cookies', async () => ({ getAll: () => [cookie] }))
  t.mock.method(globalThis, 'fetch', async () => Response.json(actor))
  t.mock.method(Pool.prototype, 'query', async (sql: string, [value]: [string | Kind[]]) => {
    if (sql.includes('from peermock.members where id=$1')) {
      return { rows: [{ id: value, nickname: 'Alex', approved_at: new Date(), preferences }] }
    }
    assert.match(sql, /from peermock\.slots/)
    return { rows: open.filter((item) => !value.length || value.includes(item)).map((item) => ({
      id: item, host_id: 'sam', nickname: 'Sam', kind: item, topic: '', starts_at: new Date(),
    })) }
  })
  const html = renderToStaticMarkup(await Community({ searchParams: Promise.resolve(kind ? { kind } : {}) }))
  return {
    selected: [...html.matchAll(/<a aria-current="page"[^>]*>([^<]*)<\/a>/g)].map((match) => match[1]),
    empty: html.includes('No open sessions match this filter yet.'),
    actions: html.match(/<a [^>]*>(?:Publish one|Show all sessions)<\/a>/g) ?? [],
  }
}

for (const [name, options, expected] of [
  ['an empty interview type offers all sessions', { kind: 'Behavioral', open: ['Coding'] },
    { selected: ['Behavioral'], empty: true, actions: [publishOne, showAll] }],
  ['empty saved preferences offer all sessions', { preferences: ['System Design', 'Behavioral'], open: ['Coding'] },
    { selected: ['System Design', 'Behavioral'], empty: true, actions: [publishOne, showAll] }],
  ['an empty All list only offers publishing', { kind: 'all', preferences: ['Behavioral'] },
    { selected: ['All'], empty: true, actions: [publishOne] }],
  ['an empty list without saved preferences only offers publishing', {},
    { selected: ['All'], empty: true, actions: [publishOne] }],
  ['matching sessions replace the empty state', { kind: 'Coding', open: ['Coding'] },
    { selected: ['Coding'], empty: false, actions: [] }],
] as [string, Parameters<typeof render>[1], object][]) {
  test(name, async (t) => assert.deepEqual(await render(t, options), expected))
}
