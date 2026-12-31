import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { Pool } from 'pg'
import { renderToStaticMarkup } from 'react-dom/server'
import Community from '../app/community/page'
import { kinds, type Kind } from '../lib/domain'
import type { Booking } from '../lib/store'

// The module object itself, so the mocked cookies reach the page.
const headers = require('next/headers')

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-key',
  DATABASE_URL: 'postgresql://127.0.0.1:1/unused',
})

const actor = { id: '00000000-0000-4000-8000-000000000001', email: 'alex@example.test' }
const publishOne = '<a class="button" href="/community?tab=publish">Publish one</a>'
const showAll = '<a class="button secondary" href="/community?kind=all">Show all sessions</a>'

type Options = {
  kind?: string; tab?: string; preferences?: Kind[]; open?: Kind[]; joined?: boolean; approved?: boolean; status?: string
  mine?: Booking[]; fetched?: () => void; invitedEmail?: string
}

async function page(t: TestContext, {
  kind, tab, preferences = [], open = [], joined = true, approved = true, status, mine = [], fetched, invitedEmail,
}: Options) {
  const session = { access_token: 'test', refresh_token: 'test', expires_at: Date.now() / 1000 + 3600, user: actor }
  const cookie = { name: 'sb-127-auth-token', value: JSON.stringify(session) }
  t.mock.method(headers, 'cookies', async () => ({
    getAll: () => [cookie],
    get: (name: string) => name === 'pm_invite' && invitedEmail ? { name, value: JSON.stringify({ email: invitedEmail, digest: 'digest' }) } : undefined,
  }))
  t.mock.method(globalThis, 'fetch', async () => Response.json(actor))
  t.mock.method(Pool.prototype, 'query', async (sql: string, [value]: [string | Kind[]]) => {
    if (sql.includes('from peermock.members where id=$1')) {
      return { rows: joined ? [{ id: value, nickname: 'Alex', approved_at: approved ? new Date() : null, preferences }] : [] }
    }
    if (sql.includes('from peermock.applications')) return { rows: status ? [{ status, reason: '' }] : [] }
    assert.match(sql, /from peermock\.slots/)
    if (tab === 'mine') {
      fetched?.()
      return { rows: mine }
    }
    return { rows: open.filter((item) => !value.length || value.includes(item)).map((item) => ({
      id: item, host_id: 'sam', nickname: 'Sam', kind: item, topic: '', starts_at: new Date(),
    })) }
  })
  return renderToStaticMarkup(await Community({ searchParams: Promise.resolve({ ...(kind && { kind }), ...(tab && { tab }) }) }))
}

async function render(t: TestContext, options: Options) {
  const html = await page(t, options)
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

for (const [name, options, checked] of [
  ['a new applicant', { joined: false }, 0],
  ['an applicant asked for changes', { approved: false, status: 'changes', preferences: ['Coding'] }, 1],
  ['an approved member', { tab: 'profile', status: 'approved', preferences: ['Coding', 'Behavioral'] }, 2],
] as [string, Options, number][]) {
  test(`the profile form explains optional practice interests to ${name}`, async (t) => {
    const html = await page(t, options)
    const fieldset = /<fieldset.*?<\/fieldset>/.exec(html)![0]
    const id = /^<fieldset [^>]*aria-describedby="([^"]+)"/.exec(fieldset)?.[1]
    assert.ok(id)
    assert.equal(html.split(`id="${id}"`).length, 2)
    assert.ok(fieldset.includes('<legend>Practice interests (optional)</legend>'
      + `<p id="${id}" class="hint">Selected types filter your initial session list. All shows every type.</p>`))
    const boxes = fieldset.match(/<input [^>]*>/g)!
    assert.equal(boxes.length, kinds.length)
    assert.equal(boxes.filter((box) => box.includes('checked=""')).length, checked)
    assert.ok(!/required/.test(fieldset))
  })
}

test('a new applicant enters the invite code unless they already did for this address', async (t) => {
  for (const [options, asked] of [
    [{ joined: false }, true],
    [{ joined: false, invitedEmail: 'other@example.test' }, true],
    [{ joined: false, invitedEmail: actor.email }, false],
    [{ approved: false, status: 'changes' }, false],
  ] as [Options, boolean][]) {
    const html = await page(t, options)
    assert.equal(html.includes('name="invite.'), asked)
    assert.equal(html.includes(`signed in as <strong>${actor.email}</strong>`), options.joined === false)
  }
})

const now = Date.parse('2030-01-15T12:00:00Z')
const minute = 60_000

// The topic names the entry. Rows without a partner are published sessions nobody has booked.
function entry(topic: string, minutes: number, {
  host = true, partner = null, canceled = false, withdrawn = false,
}: {host?: boolean; partner?: string | null; canceled?: boolean; withdrawn?: boolean} = {}): Booking {
  return {
    id: `slot-${topic}`, host_id: host ? actor.id : 'sam', nickname: '', kind: 'Coding', topic,
    starts_at: new Date(now + minutes * minute), booking_id: partner && `booking-${topic}`, partner,
    canceled_at: canceled ? new Date(now - minute) : null, withdrawn_at: withdrawn ? new Date(now - minute) : null,
  }
}

function byStartDescending(...rows: Booking[]) {
  return rows.sort((a, b) => b.starts_at.getTime() - a.starts_at.getTime())
}

async function mySessions(t: TestContext, mine: Booking[], fetched?: () => void) {
  t.mock.timers.enable({ apis: ['Date'], now })
  const html = await page(t, { tab: 'mine', mine, fetched })
  const cards = (part: string) => [...part.matchAll(/<article.*?<\/article>/g)].map(([card]) => [
    ...[...card.matchAll(/<p>(.*?)<\/p>/g)].map((match) => match[1]).reverse(),
    ...[...card.replace(/<dialog.*?<\/dialog>/, '').matchAll(/<(?:a|button) [^>]*>(.*?)<\/(?:a|button)>/g)].map((match) => match[1]),
  ].join(' | '))
  const groups = [...html.matchAll(/<h2>(Upcoming|Past and canceled)<\/h2>(.*?)<\/section>/g)]
    .map(([, heading, part]) => [heading, cards(part)] as const)
  assert.equal(cards(html).length, mine.length, 'every entry has exactly one card')
  return { html, groups }
}

test('my sessions lists upcoming entries nearest first, then ended and canceled entries newest first', async (t) => {
  const { groups } = await mySessions(t, byStartDescending(
    entry('withdrawn future', 5000, { withdrawn: true }),
    entry('waiting later', 3000),
    entry('canceled booking', 2000, { host: false, partner: 'Sam', canceled: true }),
    // Another session at the same time as the canceled one above.
    entry('booked again', 2000, { host: false, partner: 'Sam' }),
    entry('guest canceled', 1500, { canceled: true, withdrawn: true }),
    entry('guest canceled earlier', 1400, { canceled: true }),
    entry('hosting', 1000, { partner: 'Sam' }),
    entry('waiting soon', 30),
    entry('in progress', -30, { host: false, partner: 'Sam' }),
    entry('in progress unbooked', -45),
    entry('withdrawn past', -100, { withdrawn: true }),
    entry('ended', -200, { partner: 'Sam' }),
    entry('never booked', -4000),
  ))
  assert.deepEqual(groups, [
    ['Upcoming', [
      'in progress unbooked | In progress',
      'in progress | Partner · Sam | Session details',
      'waiting soon | Waiting for a partner | Remove session',
      'hosting | Partner · Sam | Session details | Remove session',
      'booked again | Partner · Sam | Session details | Cancel booking',
      'waiting later | Waiting for a partner | Remove session',
    ]],
    ['Past and canceled', [
      'withdrawn future | Canceled',
      'canceled booking | Canceled',
      'guest canceled | Canceled',
      'guest canceled earlier | Canceled',
      'withdrawn past | Canceled',
      'ended | Partner · Sam | Session details',
      'never booked | Session ended',
    ]],
  ])
})

test('my sessions tells only the host of a canceled booking that the session is closed', async (t) => {
  const note = '<p class="hint">The booking was canceled, so this session is closed. You can publish a new session with a new meeting link.</p>'
  for (const [row, shown] of [
    [entry('guest canceled', 1440, { canceled: true, withdrawn: true }), true],
    [entry('guest canceled earlier', 1440, { canceled: true }), true],
    [entry('as the guest', 1440, { host: false, partner: 'Sam', canceled: true, withdrawn: true }), false],
    [entry('removed unbooked', 1440, { withdrawn: true }), false],
    [entry('booked', 1440, { partner: 'Sam' }), false],
  ] as const) {
    assert.equal((await mySessions(t, [row])).html.includes(note), shown, row.topic)
    t.mock.timers.reset()
  }
})

test('a session leaves Upcoming exactly 60 minutes after it starts', async (t) => {
  const last = entry('last moment', -60, { partner: 'Sam' })
  last.starts_at = new Date(last.starts_at.getTime() + 1)
  const { groups } = await mySessions(t, [last, entry('just ended', -60, { partner: 'Sam' })])
  assert.deepEqual(groups, [
    ['Upcoming', ['last moment | Partner · Sam | Session details']],
    ['Past and canceled', ['just ended | Partner · Sam | Session details']],
  ])
})

test('an unbooked session is in progress from its start until exactly 60 minutes later', async (t) => {
  const last = entry('last moment', -60)
  last.starts_at = new Date(last.starts_at.getTime() + 1)
  const { groups } = await mySessions(t, [entry('starting now', 0), last, entry('just ended', -60)])
  assert.deepEqual(groups, [
    ['Upcoming', ['last moment | In progress', 'starting now | In progress']],
    ['Past and canceled', ['just ended | Session ended']],
  ])
})

for (const [heading, row, card] of [
  ['Upcoming', entry('only', 30), 'only | Waiting for a partner | Remove session'],
  ['Past and canceled', entry('only', 30, { withdrawn: true }), 'only | Canceled'],
] as const) {
  test(`my sessions shows only the ${heading} heading when the other group is empty`, async (t) => {
    const { html, groups } = await mySessions(t, [row])
    assert.deepEqual(groups, [[heading, [card]]])
    assert.equal(html.match(/<h2>/g)?.length, 1)
    assert.ok(!html.includes('class="empty"'))
  })
}

test('my sessions keeps its empty state without group headings', async (t) => {
  const { html } = await mySessions(t, [])
  assert.ok(html.includes('<div class="empty">You haven’t published or booked a session yet. <a href="/community">Browse open sessions</a></div>'))
  assert.ok(!html.includes('<h2>'))
})

test('my sessions reads the clock once for every card', async (t) => {
  const { groups } = await mySessions(t, [entry('second', 50), entry('first', 40)], () => {
    let reads = 0
    t.mock.method(Date, 'now', () => now + reads++ * 1440 * minute)
  })
  assert.deepEqual(groups, [['Upcoming', [
    'first | Waiting for a partner | Remove session',
    'second | Waiting for a partner | Remove session',
  ]]])
})

const text = (html: string) => html.replace(/<[^>]*>/g, '')

for (const [name, row, title, body, buttons] of [
  ['a host with a booking', entry('booked', 1440, { partner: 'Sam' }), 'Remove this session?',
    'Your Coding session on Wed, Jan 16, 2030, 12:00 UTC will be removed. Sam’s booking will also be canceled, and we’ll email you both.',
    ['Keep session', 'Remove session']],
  ['a host without a booking', { ...entry('open', 1440), kind: 'Behavioral' }, 'Remove this session?',
    'Your Behavioral session on Wed, Jan 16, 2030, 12:00 UTC will be removed, and members will no longer be able to book it.',
    ['Keep session', 'Remove session']],
  ['a guest', { ...entry('guest', 1440, { host: false, partner: 'Sam' }), kind: 'System Design' }, 'Cancel your booking?',
    'Your booking for Sam’s System Design session on Wed, Jan 16, 2030, 12:00 UTC will be canceled, and we’ll email you both. The session will also close, so nobody can book it again.',
    ['Keep booking', 'Cancel booking']],
] as [string, Booking, string, string, string[]][]) {
  test(`my sessions asks ${name} to confirm`, async (t) => {
    const { html } = await mySessions(t, [row])
    const [outside, dialog] = html.split(/(?=<dialog)|<\/dialog>/)
    assert.ok(!outside.includes(`value="${row.id}"`), 'nothing outside the dialog submits this session')
    const labelled = (attribute: string) => {
      const id = new RegExp(`^<dialog [^>]*${attribute}="([^"]+)"`).exec(dialog)![1]
      return text(dialog.split(`id="${id}">`)[1].split(/<\/(?:h2|p)>/)[0])
    }
    assert.equal(labelled('aria-labelledby'), title)
    assert.equal(labelled('aria-describedby'), body)
    assert.deepEqual([...dialog.matchAll(/<button.*?<\/button>/g)].map(([button]) => text(button)), buttons)
    assert.ok(dialog.includes(`name="id" value="${row.id}"`))
    assert.ok(dialog.includes(`name="booking" value="${row.booking_id ?? ''}"`))
  })
}

test('canceled entries have no action or dialog', async (t) => {
  const { html } = await mySessions(t, [
    entry('withdrawn', 1440, { withdrawn: true }), entry('canceled', 1440, { host: false, partner: 'Sam', canceled: true }),
  ])
  assert.ok(!/<dialog|<form action|<button class="secondary"/.test(html.split('<main')[1]))
})
