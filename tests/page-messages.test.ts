import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime'
import { Pool } from 'pg'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as actions from '../app/actions'
import Admin from '../app/admin/page'
import Community from '../app/community/page'
import MockPage from '../app/mock/[id]/page'
import { InputError, ownField, text } from '../lib/domain'

// The module objects themselves, so the mocks reach the actions and pages.
const headers = require('next/headers')
const cache = require('next/cache')

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-key',
  DATABASE_URL: 'postgresql://127.0.0.1:1/unused',
})

const actor = { id: '00000000-0000-4000-8000-000000000001', email: 'alex@example.test' }
const id = '00000000-0000-4000-8000-000000000002'
const booking = '00000000-0000-4000-8000-000000000003'
const hour = 3600000

type Row = Record<string, unknown>
// `member` is null before someone applies. `rows` answers the first query containing its key.
type State = { member?: Row | null; target?: Row; rows?: Record<string, Row[]>; invited?: boolean }

function setup(t: TestContext, { member = {}, target, rows = {}, invited = false }: State = {}) {
  const session = { access_token: 'test', refresh_token: 'test', expires_at: Date.now() / 1000 + 3600, user: actor }
  const jar = new Map([['sb-127-auth-token', JSON.stringify(session)]])
  if (invited) jar.set('pm_invite', JSON.stringify({ email: actor.email, digest: 'digest' }))
  t.mock.method(headers, 'cookies', async () => ({
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    get: (name: string) => jar.has(name) ? { name, value: jar.get(name) } : undefined,
    has: (name: string) => jar.has(name),
    set: (name: string, value: string) => { jar.set(name, value) },
    delete: (name: string) => { jar.delete(name) },
  }))
  // No next-action header, as when a form is sent without scripts.
  t.mock.method(headers, 'headers', async () => new Headers())
  t.mock.method(cache, 'revalidatePath', () => {})
  t.mock.method(globalThis, 'fetch', async () => Response.json(actor))
  const query = async (sql: string, values: unknown[] = []) => {
    // Another member than the one who is signed in.
    if (target && sql.includes('from peermock.members where id=$1') && values[0] === id) return { rows: [{ id, ...target }], rowCount: 1 }
    const known = Object.keys(rows).find((part) => sql.includes(part))
    const found = known ? rows[known]
      : sql.includes('from peermock.members where id=$1') ? member ? [{ ...actor, nickname: 'Alex', admin: true, approved_at: new Date(), preferences: [], ...member }] : []
      : sql.includes('join peermock.members p on p.id=case') ? [{ kind: 'Coding', partner: 'Sam', starts_at: new Date(Date.now() - 2 * hour), approved_at: new Date() }]
      : sql.includes('as mail_failed') ? [{}]
      : []
    return { rows: found, rowCount: found.length }
  }
  t.mock.method(Pool.prototype, 'query', query)
  t.mock.method(Pool.prototype, 'connect', async () => ({ query, release() {} }))
}

async function page(address: string) {
  const { pathname, searchParams } = new URL(address, 'http://127.0.0.1')
  // Like Next.js, a repeated parameter becomes an array.
  const query = Promise.resolve(Object.fromEntries([...searchParams.keys()].map((name) => {
    const values = searchParams.getAll(name)
    return [name, values.length > 1 ? values : values[0]]
  })))
  const content = pathname === '/admin' ? await Admin({ searchParams: query })
    : pathname === '/community' ? await Community({ searchParams: query })
    : await MockPage({ params: Promise.resolve({ id: pathname.split('/')[2] }) })
  return renderToStaticMarkup(createElement(SearchParamsContext.Provider, { value: searchParams as never }, content))
}

const notices = (html: string) => html.match(/<p class="notice (?:error|success)[^>]*>.*?<\/p>/g) ?? []

async function shows(run: (form: FormData) => Promise<unknown>, fields: Record<string, string>, path: string, message: string, kind = 'error') {
  const form = new FormData()
  for (const [name, value] of Object.entries(fields)) form.set(name, value)
  let address = ''
  await assert.rejects(run(form), (redirect: { digest?: string }) => {
    address = String(redirect.digest).split(';')[2]
    return true
  })
  assert.equal(address.split(/[?&](?:error|done)=/)[0], path)
  const html = await page(address)
  assert.deepEqual(notices(html), [`<p class="notice ${kind}" role="${kind === 'error' ? 'alert' : 'status'}">${message}</p>`])
  return html
}

// Fields a member can edit, as the pages name them.
const own = (fields: Record<string, string>) => Object.fromEntries(Object.entries(fields).map(([name, value]) => [ownField(name, actor.id), value]))
const profile = { nickname: 'Alex', linkedin: 'https://www.linkedin.com/in/fictional-alex', company: 'Example Labs', title: 'Engineer' }
const slot = { kind: 'Coding', startsAt: new Date(Date.now() + 24 * hour).toISOString(), topic: 'Trees', meeting: 'https://meet.example.test/trees' }
const long = 'a'.repeat(601)
const feedback = (form: FormData) => actions.saveFeedback(null, form)
const report = (form: FormData) => actions.reportBooking(null, form)

const contact = (about: string) => `For ${about}, <a href="https://github.com/jackchenwsu/peermock/security/advisories/new" target="_blank" rel="noreferrer">send a private report on GitHub</a>.`
  + ' You need a GitHub account. The form is written for security problems, but you can ask a question there. Please don’t put personal information in public GitHub issues.'

const permission = 'You don’t have permission to perform this action.'
const missing = 'Record not found.'
const conflict = 'You already have a session or booking at this time.'
const outdated = 'That page was out of date, so nothing was saved. Make your changes again on this page.'
const outdatedAdmin = 'That page was out of date, so nothing was changed. Check what this page shows now before you try again.'
const started = 'This session has started, was canceled, or doesn’t belong to you.'
const claimable = (host_id: string) => ({ 'b.guest_id from peermock.slots s\n      join': [{ id, host_id, starts_at: new Date() }] })
const cancelable = (row: Row) => ({ 'select s.id,s.host_id,b.id as booking_id': [{ id, ...row }] })
const openReport = { 'select 1 from peermock.reports': [{}] }
const overlap = { "interval '1 hour'\n      and s.starts_at >": [{}] }

for (const [name, run, path, cases] of [
  ['saving a profile', actions.submitProfile, '/community?tab=profile', [
    [{ ...profile, nickname: 'A' }, 'community name must be between 2 and 30 characters.'],
    [{ ...profile, linkedin: ' ' }, 'LinkedIn profile must be between 1 and 500 characters.'],
    [{ ...profile, linkedin: 'https://example.test/alex' }, 'Enter a valid LinkedIn profile URL, such as https://www.linkedin.com/in/your-name.'],
    [{ ...profile, company: ' ' }, 'company must be between 1 and 120 characters.'],
    [{ ...profile, title: ' ' }, 'job title must be between 1 and 120 characters.'],
    [profile, 'This member account is suspended.', { member: { suspended: true } }],
    [profile, 'You already have an application under review.', { rows: { "member_id=$1 and status='pending'": [{}] } }],
    [profile, `That profile cannot be linked. ${contact('help')}`, { rows: { 'union all': [{}] } }],
    [profile, 'Profile saved.', {}, 'success'],
  ]],
  ['publishing a session', actions.publishSlot, '/community?tab=publish', [
    [{ ...slot, kind: 'Other' }, 'Choose an interview type.'],
    [{ ...slot, startsAt: '' }, 'Choose a valid local date and time.'],
    [{ ...slot, topic: long }, 'practice topic must be between 0 and 240 characters.'],
    [{ ...slot, meeting: ' ' }, 'meeting link must be between 1 and 1200 characters.'],
    [{ ...slot, meeting: 'http://meet.example.test' }, 'Enter a valid HTTPS meeting link.'],
    [slot, permission, { member: { approved_at: null } }],
    [{ ...slot, startsAt: '2020-01-01T00:00:00.000Z' }, 'Choose a future time.'],
    [slot, conflict, { rows: overlap }],
  ]],
  ['publishing a session that is accepted', actions.publishSlot, '/community?tab=mine', [
    [slot, 'Session published.', {}, 'success'],
  ]],
  ['booking a session', actions.bookSlot, '/community', [
    [{}, missing],
    [{ id }, permission, { member: { approved_at: null } }],
    [{ id }, 'This session is no longer available.'],
    [{ id }, 'You can’t book your own session.', { rows: claimable(actor.id) }],
    [{ id }, conflict, { rows: { ...claimable('sam'), ...overlap } }],
  ]],
  ['booking a session that is accepted', actions.bookSlot, `/mock/${booking}`, [
    [{ id }, 'Session booked.', { rows: { ...claimable('sam'), 'insert into peermock.bookings': [{ id: booking }] } }, 'success'],
  ]],
  ['canceling from My sessions', actions.cancelSlot, '/community?tab=mine', [
    [{}, missing],
    [{ id }, started],
    [{ id }, 'This session changed since you opened the page. Check the details and confirm again.',
      { rows: cancelable({ host_id: actor.id, booking_id: booking, guest_id: 'sam' }) }],
    [{ id }, 'Canceled.', { rows: cancelable({ host_id: actor.id }) }, 'success'],
  ]],
  ['canceling as an admin', actions.cancelSlot, '/admin', [
    [{ admin: 'true' }, missing],
    [{ admin: 'true', id }, started],
    [{ admin: 'true', id }, 'Canceled.', { rows: cancelable({ host_id: 'sam' }) }, 'success'],
  ]],
  ['reviewing an application', actions.reviewApplication, '/admin', [
    [{ id, decision: 'approve', reason: long }, 'notes must be between 0 and 600 characters.'],
    [{ id, decision: 'changes', reason: 'a' }, 'notes must be between 4 and 600 characters.'],
    [{ decision: 'approve', reason: '' }, missing],
    [{ id, decision: 'approve', reason: '' }, 'This application has already been handled or the account is suspended.'],
    [{ id, decision: 'approve', reason: '' }, 'Application updated.', { rows: { 'select a.* from peermock.applications': [{ member_id: id }] } }, 'success'],
  ]],
  ['handling a report on a later page', actions.moderate, '/admin?reports=2', [
    [{ page: '2', id, decision: 'other' }, 'Invalid action.'],
    [{ page: '2', decision: 'resolve' }, missing],
    // What the page sent before it asked for confirmation.
    [{ page: '2', id, subject: id, decision: 'suspend' }, 'Invalid action.'],
    [{ page: '2', id, decision: 'resolve' }, 'Report updated.', {}, 'success'],
  ]],
  ['suspending from a later page', actions.suspendAccount, '/admin?reports=2&suspended=3', [
    [{ page: '2', suspended: '3' }, outdatedAdmin],
    [{ page: '2', suspended: '3', subject: id, report: booking, version: '7' }, outdatedAdmin, { target: { suspended: false, version: '8' }, rows: openReport }],
    [{ page: '2', suspended: '3', subject: id, report: booking, version: '7' }, 'This account cannot be suspended.',
      { target: { admin: true, suspended: false, version: '7' }, rows: openReport }],
    [{ page: '2', suspended: '3', subject: id, report: booking, version: '7' }, 'Account suspended.', { target: { suspended: false, version: '7' }, rows: openReport }, 'success'],
  ]],
  ['restoring from a later page', actions.restoreAccess, '/admin?suspended=3', [
    [{ suspended: '3' }, outdatedAdmin],
    [{ suspended: '3', id, version: '7' }, outdatedAdmin, { target: { suspended: true, version: '8' } }],
    [{ suspended: '3', id, version: '7' }, missing, { target: { admin: true, suspended: true, version: '7' } }],
    [{ suspended: '3', id, version: '7' }, 'Access restored.', { target: { suspended: true, version: '7' } }, 'success'],
  ]],
  ['rotating the invite code', actions.rotateInvite, '/admin', [[{}, 'Invite code rotated.', {}, 'success']]],
  ['saving feedback without scripts', feedback, `/mock/${booking}`, [
    [{ id: booking, outcome: 'completed' }, 'You can leave feedback after the session ends.', { rows: { 'end as partner': [{ ended: false }] } }],
    [{ id: booking, outcome: 'completed' }, 'Feedback saved.', { rows: { 'end as partner': [{ ended: true }], 'insert into peermock.feedback': [{}] } }, 'success'],
  ]],
  ['sending a report without scripts', report, `/mock/${booking}`, [
    [{ id: booking, reason: 'No link.' }, 'This report was not saved. We already have an earlier report from you for this session, so we can’t add another right now.',
      { rows: { 'end as partner': [{ ended: true }] } }],
    [{ id: booking, reason: 'No link.' }, 'Report submitted.', { rows: { 'end as partner': [{ ended: true }], 'insert into peermock.reports': [{}] } }, 'success'],
  ]],
] as [string, (form: FormData) => Promise<unknown>, string, [Record<string, string>, string, State?, string?][]][]) {
  test(`every message appears after ${name}`, async (t) => {
    for (const [fields, message, state, kind] of cases) {
      setup(t, state)
      const { id, decision, admin, page, suspended, subject, report, version, booking, ...edited } = fields
      const fixed = Object.fromEntries(Object.entries({ id, decision, admin, page, suspended, subject, report, version, booking }).filter(([, value]) => value))
      await shows(run, { ...fixed, ...own(edited) }, path, message, kind)
    }
  })
}

test('every field a member can edit is named for that member', async (t) => {
  for (const [path, state, expected] of [
    [`/mock/${booking}`, {}, ['version', 'outcome', 'note', 'reason']],
    ['/community?tab=publish', {}, ['kind', 'localStartsAt', 'topic', 'meeting']],
    ['/community', { member: null }, ['invite', 'nickname', 'linkedin', 'company', 'title', 'preferences', 'preferences', 'preferences']],
    ['/admin', { rows: { "a.status='pending'": [{ id, preferences: [], submitted_at: new Date() }] } }, ['reason']],
  ] as [string, State, string[]][]) {
    setup(t, state)
    const fields = (await page(path)).match(/<(?:input|select|textarea) [^>]*>/g)!.filter((field) => !field.includes('type="hidden"'))
    assert.deepEqual(fields.map((field) => / name="([^"]*)"/.exec(field)?.[1]), expected.map((name) => ownField(name, actor.id)), path)
  }
})

test('a form is saved for the member it was shown to, and for nobody else', async (t) => {
  for (const [run, fields, path, saved] of [
    [actions.submitProfile, profile, '/community?tab=profile', '/community?tab=profile&done=Profile%20saved.'],
    [actions.publishSlot, slot, '/community?tab=publish', '/community?tab=mine&done=Session%20published.'],
    [actions.reviewApplication, { reason: 'Clear.' }, '/admin', '/admin?done=Application%20updated.'],
  ] as const) {
    for (const [member, address] of [[id, path], [actor.id, saved]]) {
      setup(t, { rows: { 'select a.* from peermock.applications': [{ member_id: id }] } })
      const form = new FormData()
      for (const [name, value] of Object.entries({ id, decision: 'approve' })) form.set(name, value)
      for (const [name, value] of Object.entries(fields)) form.set(ownField(name, member), value)
      await assert.rejects(run(form), (redirect: { digest?: string }) => {
        assert.equal(String(redirect.digest).split(';')[2], address)
        return true
      })
    }
  }
})

test('a form that names no member is not saved, and says what to do', async (t) => {
  for (const [run, fields, path] of [
    [actions.submitProfile, profile, '/community?tab=profile'],
    [actions.publishSlot, slot, '/community?tab=publish'],
    [actions.reviewApplication, { id, decision: 'approve', reason: 'Clear.' }, '/admin'],
    [feedback, { id: booking, outcome: 'completed', note: 'Thanks.' }, `/mock/${booking}`],
    [report, { id: booking, reason: 'No link.' }, `/mock/${booking}`],
  ] as [(form: FormData) => Promise<unknown>, Record<string, string>, string][]) {
    setup(t, { rows: { 'end as partner': [{ ended: true }], 'select a.* from peermock.applications': [{ member_id: id }] } })
    const form = new FormData()
    for (const [name, value] of Object.entries(fields)) form.set(name, value)
    const { connect } = Pool.prototype
    // Every save starts a transaction on its own connection.
    Object.assign(Pool.prototype, { connect: () => assert.fail('Expected nothing to be saved') })
    try {
      await assert.rejects(run(form), (redirect: { digest?: string }) => {
        const [address, message] = String(redirect.digest).split(';')[2].split(/[?&]error=/)
        assert.deepEqual([address, decodeURIComponent(message)], [path, outdated])
        return true
      })
    } finally {
      Object.assign(Pool.prototype, { connect })
    }
    assert.deepEqual(notices(await page(`${path}${path.includes('?') ? '&' : '?'}error=${encodeURIComponent(outdated)}`)), [`<p class="notice error" role="alert">${outdated}</p>`])
  }
})

test('an applicant whose saved invite is rejected can enter another', async (t) => {
  setup(t, { member: null, invited: true })
  assert.ok(!(await page('/community')).includes('name="invite.'))
  const html = await shows(actions.submitProfile, own(profile), '/community?tab=profile',
    'That invite code is invalid or has been rotated. Enter the current code.')
  assert.ok(html.includes('name="invite.'))
})

test('a suspended member can follow a link to ask questions', async (t) => {
  setup(t, { member: { suspended: true } })
  assert.ok((await page('/community')).includes(`<h1>Account suspended</h1><p>${contact('questions')}</p>`))
})

test('the pages show no message for any other value', async (t) => {
  const known = { error: encodeURIComponent(missing), done: 'Canceled.' }
  for (const [path, state] of [
    ['/community?kind=all'], ['/community?tab=profile'], ['/community?tab=publish'], ['/community?tab=mine'],
    ['/community?tab=profile', { member: null, invited: true }], ['/admin?reports=1'], [`/mock/${booking}?`],
  ] as [string, State?][]) {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
    setup(t, state)
    const plain = await page(path)
    assert.deepEqual(notices(plain), [])
    for (const key of ['error', 'done'] as const) {
      for (const value of [
        'Other text', 'That%20profile%20cannot%20be%20linked.%20Other', '', '%20', '%E0%A4%A', '%00', '0', 'constructor', `${known[key]}%20Other`,
        `${known[key]}&${key}=${known[key]}`, `${known[key]}&${key}=Other`, `Other&${key}=${known[key]}`,
        known[key === 'error' ? 'done' : 'error'],
      ]) {
        assert.equal(await page(`${path}&${key}=${value}`), plain, `${path} ${key}=${value}`)
      }
    }
    t.mock.timers.reset()
  }
})

test('a canceled session has its own page for its participants, and the usual 404 for anyone else', async (t) => {
  const gone = { 'join peermock.members p on p.id=case': [] }
  for (const [row, message] of [
    [{ hosting: false, closed: null }, 'This session was canceled, so this link no longer works.'],
    [{ hosting: true, closed: true }, 'The booking was canceled, so this session is closed. You can publish a new session with a new meeting link.'],
    [{ hosting: true, closed: false }, 'This booking was canceled, so this link no longer works. The session has a newer booking under My sessions.'],
  ] as const) {
    setup(t, { rows: { ...gone, 'b.canceled_at is not null or s.withdrawn_at is not null': [row] } })
    const html = await page(`/mock/${booking}`)
    const main = html.match(/<main[^>]*>(.*)<\/main>/)?.[1]
    assert.equal(main, `<section class="narrow"><h1>Session canceled</h1><p>${message}</p>`
      + '<a class="button" href="/community">Back to the community page</a></section>')
    // A form sent without scripts can return here with a message about the session.
    assert.equal(await page(`/mock/${booking}?error=This%20booking%20is%20no%20longer%20available.`), html)
  }
  setup(t, { rows: gone })
  await assert.rejects(page(`/mock/${booking}`), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' })
})

test('typecheck rejects a message that the pages would not show', () => {
  // @ts-expect-error This message is not listed.
  new InputError('Not listed.')
  // @ts-expect-error The listed message has another limit.
  assert.throws(() => text(new FormData(), 'company', 'company', 121))
})
