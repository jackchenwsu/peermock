import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from 'pg'
import { renderToStaticMarkup } from 'react-dom/server'
import { moderate } from '../app/actions'
import { GET as downloadCalendar } from '../app/mock/[id]/calendar/route'
import MockPage from '../app/mock/[id]/page'
import { db } from '../lib/db'
import * as store from '../lib/store'
import { GET as sendNotifications } from '../app/api/cron/route'

// The module object itself, so the mock reaches the action.
const headers = require('next/headers')

const adminUrl = process.env.PEERMOCK_TEST_ADMIN_URL

test('membership, schedule transactions, and booking privacy on PostgreSQL', { skip: !adminUrl }, async (t) => {
  const admin = new Client({connectionString: adminUrl})
  await admin.connect()
  t.after(async () => { await db().end(); await admin.end() })
  const [reviewer, host, first, second, pending, outsider] = Array.from({length: 6}, () => randomUUID())
  for (const actor of [reviewer, host, first, second, pending, outsider]) {
    await admin.query('insert into auth.users (id,email) values ($1,$2)', [actor, `${actor}@example.test`])
  }
  await admin.query("insert into peermock.members (id,admin,nickname,approved_at) values ($1,true,'Reviewer',now())", [reviewer])
  const digest = createHash('sha256').update(randomUUID()).digest('hex')
  await admin.query('insert into peermock.invite (digest) values ($1)', [digest])
  const profile = (actor: string) => ({
    nickname: actor.slice(0, 7), linkedin: `https://www.linkedin.com/in/${actor}`,
    company: 'Example', title: 'Software Engineer', preferences: [], digest,
  })

  await t.test('invitation, review, and resubmission gate access', async () => {
    await assert.rejects(store.submitApplication(outsider, {...profile(outsider), digest: 'wrong'}), /invite code is invalid/)
    for (const actor of [host, first, second, pending]) {
      await store.submitApplication(actor, profile(actor))
      const application = await store.latestApplication(actor)
      await assert.rejects(store.openSlots(actor, []), /permission to perform/)
      if (actor === pending) continue
      await store.review(reviewer, application.id, true, '')
    }
    await assert.rejects(store.submitApplication(outsider, profile(pending)), /cannot be linked/)
    const item = await store.latestApplication(pending)
    await store.review(reviewer, item.id, false, 'Please check the company name')
    assert.equal((await store.latestApplication(pending)).status, 'changes')
    await assert.rejects(store.openSlots(pending, []), /permission to perform/)
    await store.submitApplication(pending, profile(pending))
    assert.equal((await store.latestApplication(pending)).status, 'pending')
    await store.submitApplication(host, {...profile(host), title: 'Staff Engineer'})
    assert.equal((await store.member(host)).title, 'Software Engineer')
    await assert.rejects(store.adminData(first), /permission to perform/)
  })

  const startsAt = new Date(Date.now() + 3 * 3600000)
  const slot = {kind: 'Coding' as const, topic: 'Trees', meeting: 'https://meet.example.test/mock', startsAt}
  let slotId = ''
  let booked = ''
  let winner = ''
  let loser = ''

  await t.test('concurrent claims are exclusive and private', async () => {
    await store.publish(host, slot)
    slotId = (await store.openSlots(first, ['Coding']))[0].id
    await assert.rejects(store.claim(host, slotId), /book your own session/)
    await assert.rejects(store.claim(pending, slotId), /permission to perform/)
    const claims = await Promise.allSettled([store.claim(first, slotId), store.claim(second, slotId)])
    assert.equal(claims.filter((result) => result.status === 'fulfilled').length, 1)
    const result = claims.find((attempt) => attempt.status === 'fulfilled')!
    booked = result.value
    winner = claims[0].status === 'fulfilled' ? first : second
    loser = winner === first ? second : first
    assert.equal(await store.claim(winner, slotId), booked)
    assert.equal(await store.bookingDetail(loser, booked), undefined)
    const details = await store.bookingDetail(winner, booked)
    assert.equal(details.meeting_url, slot.meeting)
    assert.equal(details.title, 'Software Engineer')
    assert.equal('linkedin' in details, false)
    await assert.rejects(store.publish(winner, slot), /already have a session or booking/)
  })

  await t.test('canceling removes access and lets a new partner claim', async () => {
    await assert.rejects(store.cancel(loser, slotId, booked), /belong to you/)
    await store.cancel(winner, slotId, booked)
    assert.equal(await store.bookingDetail(winner, booked), undefined)
    assert.equal((await store.openSlots(loser, []))[0].id, slotId)
    const replacement = await store.claim(loser, slotId)
    assert.notEqual(replacement, booked)
    await assert.rejects(store.respond(loser, replacement, {outcome:'completed', note:''}), /after the session ends/)
    await store.respond(loser, replacement, {reason:'Possible profile impersonation'})
    assert.equal((await store.adminData(reviewer)).reports.length, 1)
    await store.suspend(reviewer, loser)
    assert.equal(await store.bookingDetail(host, replacement), undefined)
    assert.equal((await store.openSlots(winner, []))[0].id, slotId)
    const jobs = await admin.query("select kind, count(*)::int as count from peermock.notifications where ref_id=$1 group by kind", [booked])
    assert.deepEqual(Object.fromEntries(jobs.rows.map(({kind, count}) => [kind, count])), {canceled: 2, confirmed: 2, reminder: 2})
  })

  await t.test('completed sessions accept feedback visible only to the participants', async () => {
    await store.publish(host, {...slot, startsAt: new Date(Date.now() + 24 * 3600000)})
    const extra = (await store.openSlots(winner, [])).find(({ id }) => id !== slotId)!
    const confirmation = await store.claim(winner, extra.id)
    await admin.query("update peermock.slots set starts_at=now()-interval '2 hours' where id=$1", [extra.id])
    await store.respond(winner, confirmation, {outcome:'completed', note:'Good complexity explanation.'})
    await store.respond(host, confirmation, {outcome:'completed', note:'Practice more examples.'})
    assert.equal((await store.bookingDetail(host, confirmation)).partner_note, 'Good complexity explanation.')
    assert.equal(await store.bookingDetail(outsider, confirmation), undefined)
    assert.equal((await store.adminData(reviewer)).metrics.completed, 1)
  })

  await t.test('notification worker skips canceled reminders and retries with stable keys', async (t) => {
    process.env.CRON_SECRET = 'test-cron'
    process.env.RESEND_API_KEY = 'test-mail'
    process.env.MAIL_FROM = 'PeerMock <sender@example.test>'
    process.env.APP_URL = 'https://peermock.example.test'
    const sent: { key: string; subject: string; text: string }[] = []
    let available = false
    t.mock.method(globalThis, 'fetch', async (_input: string, init: RequestInit) => {
      sent.push({ key: new Headers(init.headers).get('Idempotency-Key')!, ...JSON.parse(String(init.body)) })
      return new Response(null, { status: available ? 200 : 503 })
    })
    const request = () => new Request('http://localhost/api/cron', { headers: { authorization: 'Bearer test-cron' } })
    assert.equal((await sendNotifications(new Request('http://localhost/api/cron'))).status, 401)
    await admin.query('update peermock.notifications set due_at=now()')
    assert.equal((await sendNotifications(request())).status, 200)
    assert.ok(sent.some((message) => message.subject.includes('session canceled')))
    assert.ok(sent.every((message) => !/coming up|session confirmed/.test(message.subject)))
    assert.ok(sent.every((message) => !message.text.includes('meet.example.test')))
    const firstKeys = sent.map(({key}) => key).sort()
    assert.equal((await sendNotifications(request())).status, 200)
    assert.equal(sent.length, firstKeys.length)
    available = true
    await admin.query('update peermock.notifications set due_at=now() where done_at is null')
    await sendNotifications(request())
    assert.deepEqual(sent.slice(firstKeys.length).map(({key}) => key).sort(), firstKeys)
  })

  await t.test('a host removes a session only with the booking they were shown', async (t) => {
    const [owner, guestA, guestB] = Array.from({length: 3}, () => randomUUID())
    for (const actor of [owner, guestA, guestB]) {
      await admin.query('insert into auth.users (id,email) values ($1,$2)', [actor, `${actor}@example.test`])
      await admin.query("insert into peermock.members (id,nickname,approved_at) values ($1,'Member',now())", [actor])
    }
    const changed = { message: 'This session changed since you opened the page. Check the details and confirm again.' }
    const notYours = /doesn’t belong to you/
    const open = async () => {
      await store.publish(owner, slot)
      return (await store.openSlots(guestA, [])).find(({ host_id }) => host_id === owner)!.id
    }
    const state = async (id: string) => ({
      slot: (await admin.query('select * from peermock.slots where id=$1', [id])).rows[0],
      bookings: (await admin.query('select * from peermock.bookings where slot_id=$1 order by id', [id])).rows,
      notifications: (await admin.query(`select n.* from peermock.notifications n
        join peermock.bookings b on b.id=n.ref_id where b.slot_id=$1 order by n.id`, [id])).rows,
    })
    const refused = async (actor: string, id: string, booking: string | null, error: typeof changed | RegExp) => {
      const before = await state(id)
      await assert.rejects(store.cancel(actor, id, booking), error)
      assert.deepEqual(await state(id), before)
    }
    const assertRemoved = async (id: string, booking: string | null) => {
      const { slot, bookings, notifications } = await state(id)
      assert.ok(slot.withdrawn_at)
      assert.ok(bookings.every(({ canceled_at }) => canceled_at))
      if (booking) {
        const canceled = notifications.filter(({ kind, ref_id }) => kind === 'canceled' && ref_id === booking)
        assert.equal(canceled.length, 2)
        assert.equal(new Set(canceled.map(({ member_id }) => member_id)).size, 2)
      }
    }

    await t.test('described none, now booked', async () => {
      const id = await open()
      const booking = await store.claim(guestA, id)
      await refused(owner, id, null, changed)
      await refused(outsider, id, null, /permission to perform/)
      await refused(guestB, id, null, notYours)
      await refused(guestB, id, booking, notYours)
      await store.cancel(owner, id, booking)
      await assertRemoved(id, booking)
      await refused(owner, id, booking, notYours)
    })

    for (const [name, next] of [['another guest', guestB], ['the same guest', guestA]]) {
      await t.test(`described one booking, now booked again by ${name}`, async () => {
        const id = await open()
        const old = await store.claim(guestA, id)
        await store.cancel(guestA, id, old)
        const current = await store.claim(next, id)
        await refused(owner, id, old, changed)
        await refused(owner, id, null, changed)
        await refused(guestA, id, old, notYours)
        await store.cancel(owner, id, current)
        await assertRemoved(id, current)
      })
    }

    await t.test('described a booking that was canceled, now none', async () => {
      const id = await open()
      const old = await store.claim(guestA, id)
      await store.cancel(guestA, id, old)
      const { notifications } = await state(id)
      await store.cancel(owner, id, old)
      await assertRemoved(id, old)
      assert.deepEqual((await state(id)).notifications, notifications)
    })

    await t.test('the admin page removes whatever is booked, but not from My sessions', async () => {
      const id = await open()
      const booking = await store.claim(guestA, id)
      await store.cancel(reviewer, id, null, true)
      await assertRemoved(id, booking)

      await admin.query('update peermock.members set admin=true where id=$1', [owner])
      const own = await open()
      const theirs = await store.claim(guestA, own)
      await refused(owner, own, null, changed)
      await store.cancel(owner, own, null, true)
      await assertRemoved(own, theirs)
    })

    // Hold the lock that both transactions need, so they queue in a known order.
    const waiting = async (count: number) => {
      for (let attempt = 0; attempt < 200; attempt++) {
        const { rows: [{ queued }] } = await admin.query(`select count(*)::int as queued from pg_locks
          where locktype='advisory' and classid=20261207 and objid=1 and not granted`)
        if (queued === count) return
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      assert.fail(`Expected ${count} waiting transactions`)
    }
    for (const first of ['claim', 'removal']) {
      await t.test(`a removal racing a claim, ${first} first`, async () => {
        const id = await open()
        const run = { claim: () => store.claim(guestA, id), removal: () => store.cancel(owner, id, null) }
        const order = first === 'claim' ? [run.claim, run.removal] : [run.removal, run.claim]
        await admin.query('select pg_advisory_lock(20261207, 1)')
        const attempts: Promise<PromiseSettledResult<string | void>[]>[] = []
        try {
          for (const [index, start] of order.entries()) {
            attempts.push(Promise.allSettled([start()]))
            await waiting(index + 1)
          }
        } finally {
          await admin.query('select pg_advisory_unlock(20261207, 1)')
        }
        const [[winner], [late]] = await Promise.all(attempts)
        assert.equal(winner.status, 'fulfilled')
        assert.ok(late.status === 'rejected')
        const { slot, bookings, notifications } = await state(id)
        if (first === 'claim') {
          assert.equal(late.reason.message, changed.message)
          assert.equal(slot.withdrawn_at, null)
          assert.equal(bookings.length, 1)
          assert.equal(bookings[0].canceled_at, null)
          assert.ok(notifications.every(({ kind }) => kind !== 'canceled'))
          await store.cancel(owner, id, bookings[0].id)
        } else {
          assert.match(late.reason.message, /no longer available/)
          assert.ok(slot.withdrawn_at)
          assert.deepEqual([bookings, notifications], [[], []])
        }
      })
    }
  })

  // Two members with a past session. Its bookings are created directly, because sessions can only be booked ahead.
  const pair = async () => {
    const actors = [randomUUID(), randomUUID()]
    for (const actor of actors) {
      await admin.query('insert into auth.users (id,email) values ($1,$2)', [actor, `${actor}@example.test`])
      await admin.query("insert into peermock.members (id,nickname,approved_at) values ($1,'Member',now())", [actor])
    }
    return actors
  }
  const pastBooking = async (host: string, guest: string) => (await admin.query<{ id: string }>(`
    with slot as (
      insert into peermock.slots (host_id,kind,starts_at,meeting_url)
      values ($1,'Coding',now()-interval '2 hours','https://meet.example.test/past') returning id
    ) insert into peermock.bookings (slot_id,guest_id) select id,$2 from slot returning id
  `, [host, guest])).rows[0].id

  await t.test('a session link says canceled only to the host and guest of that booking', async (t) => {
    const add = async (approved = true) => {
      const actor = randomUUID()
      await admin.query('insert into auth.users (id,email) values ($1,$2)', [actor, `${actor}@example.test`])
      await admin.query('insert into peermock.members (id,nickname,approved_at) values ($1,$2,$3)', [actor, 'Member', approved ? new Date() : null])
      return actor
    }
    const [owner, guest, next, unrelated, applicant] = [await add(), await add(), await add(), await add(), await add(false)]
    let actor = ''
    Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-key' })
    t.mock.method(globalThis, 'fetch', async () => Response.json({ id: actor }))
    t.mock.method(headers, 'cookies', async () => {
      const session = { access_token: 'test', refresh_token: 'test', expires_at: Date.now() / 1000 + 3600, user: { id: actor } }
      return { getAll: () => [{ name: 'sb-127-auth-token', value: JSON.stringify(session) }] }
    })
    const sees = async (viewer: string, id: string) => {
      actor = viewer
      const params = Promise.resolve({ id })
      const calendar = (await downloadCalendar(new Request('http://127.0.0.1/'), { params })).status
      const page = await MockPage({ params }).then((content) => (
        renderToStaticMarkup(content).includes('<h1>Session canceled</h1>') ? 'canceled' : 'details'
      ), (error: { digest?: string }) => {
        assert.equal(error.digest, 'NEXT_HTTP_ERROR_FALLBACK;404')
        return '404'
      })
      assert.equal(calendar, page === 'details' ? 200 : 404)
      return page
    }
    const expectSeen = async (id: string, expected: [string, string][]) => {
      for (const [index, [viewer, page]] of expected.entries()) assert.equal(await sees(viewer, id), page, `viewer ${index + 1}`)
      for (const viewer of [unrelated, reviewer, applicant]) assert.equal(await sees(viewer, id), '404')
    }
    const book = async (host = owner, by = guest) => {
      await store.publish(host, slot)
      const id = (await store.openSlots(by, [])).find(({ host_id }) => host_id === host)!.id
      return { id, booking: await store.claim(by, id) }
    }

    await t.test('the guest canceled, then someone else booked it and the host removed it', async () => {
      const { id, booking } = await book()
      await expectSeen(booking, [[owner, 'details'], [guest, 'details'], [next, '404']])
      await store.cancel(guest, id, booking)
      const first: [string, string][] = [[owner, 'canceled'], [guest, 'canceled'], [next, '404']]
      await expectSeen(booking, first)
      const later = await store.claim(next, id)
      await expectSeen(booking, first)
      await expectSeen(later, [[owner, 'details'], [next, 'details'], [guest, '404']])
      await store.cancel(owner, id, later)
      await expectSeen(booking, first)
      await expectSeen(later, [[owner, 'canceled'], [next, 'canceled'], [guest, '404']])
      for (const participant of [owner, next]) {
        await assert.rejects(store.respond(participant, later, { reason: 'No link' }), /no longer available/)
        await assert.rejects(store.respond(participant, later, { outcome: 'completed', note: '' }), /no longer available/)
      }
      await admin.query("update peermock.slots set starts_at=now()-interval '2 hours' where id=$1", [id])
      await expectSeen(later, [[owner, 'canceled'], [next, 'canceled'], [guest, '404']])
      // Links use the booking's ID, never the session's.
      await expectSeen(id, [[owner, '404'], [guest, '404'], [next, '404']])
    })

    await t.test('the same guest canceled and booked it again', async () => {
      const { id, booking } = await book()
      await store.cancel(guest, id, booking)
      const again = await store.claim(guest, id)
      await expectSeen(booking, [[owner, 'canceled'], [guest, 'canceled']])
      await expectSeen(again, [[owner, 'details'], [guest, 'details']])
      await store.cancel(owner, id, again)
    })

    await t.test('an admin removed it', async () => {
      const { id, booking } = await book()
      await store.cancel(reviewer, id, null, true)
      await expectSeen(booking, [[owner, 'canceled'], [guest, 'canceled']])
    })

    await t.test('the session is withdrawn but its booking was not marked', async () => {
      const { id, booking } = await book()
      await admin.query('update peermock.slots set withdrawn_at=now() where id=$1', [id])
      await expectSeen(booking, [[owner, 'canceled'], [guest, 'canceled']])
    })

    for (const role of ['host', 'guest']) {
      await t.test(`the ${role} was suspended`, async () => {
        const suspended = await add()
        const { booking } = await (role === 'host' ? book(suspended) : book(owner, suspended))
        const past = await pastBooking(owner, suspended)
        await store.suspend(reviewer, suspended)
        await expectSeen(booking, [[suspended, '404'], [role === 'host' ? guest : owner, 'canceled']])
        await expectSeen(past, [[suspended, '404'], [owner, 'details']])
      })
    }

    await t.test('the ID is unknown or malformed', async () => {
      for (const id of [randomUUID(), 'not-an-id']) await expectSeen(id, [[owner, '404'], [guest, '404']])
    })
  })

  await t.test('a repeat report is saved unless its text is identical', async () => {
    const [partner, reporter] = await pair()
    const booking = await pastBooking(partner, reporter)
    const send = (reason: string, actor = reporter) => store.respond(actor, booking, { reason })
    const stored = async () => (await admin.query('select * from peermock.reports where booking_id=$1 order by created_at,id', [booking])).rows

    await assert.rejects(send('Not mine', host), /no longer available/)
    assert.deepEqual((await Promise.all([send('No link'), send('No link')])).sort(), ['duplicate', 'saved'])
    const [first] = await stored()
    assert.deepEqual([first.reporter_id, first.subject_id, first.reason, first.resolved_at], [reporter, partner, 'No link', null])
    const open = async () => (await store.adminData(reviewer)).reports.map(({ id }) => id)
    for (const reason of ['New details', 'Details after handling']) {
      const before = await stored()
      assert.equal(await send('No link'), 'duplicate')
      assert.deepEqual(await stored(), before)
      assert.deepEqual((await Promise.all([send(reason), send(reason)])).sort(), ['duplicate', 'saved'])
      const after = await stored()
      const added = after.at(-1)
      assert.deepEqual(after.slice(0, -1), before)
      assert.deepEqual([added.reporter_id, added.subject_id, added.reason, added.resolved_at], [reporter, partner, reason, null])
      assert.ok((await open()).includes(added.id))

      await admin.query('update peermock.reports set resolved_at=now() where id=$1', [before.at(-1).id])
      assert.deepEqual((await stored()).filter(({ id }) => id !== before.at(-1).id), after.filter(({ id }) => id !== before.at(-1).id))
      assert.ok((await open()).includes(added.id))
    }
    assert.equal(await send('No link', partner), 'saved')
    assert.equal((await stored()).length, 4)
  })

  await t.test('admins can page through every open report in a stable order', async (t) => {
    await admin.query('update peermock.reports set resolved_at=now() where resolved_at is null')
    const empty = await store.adminData(reviewer, 3)
    assert.deepEqual([empty.reports, empty.openReports], [[], { total: 0, page: 1, pages: 1 }])

    const [host, guest] = await pair()
    const size = store.reportsPerPage
    for (let index = 0; index <= size * 2; index++) {
      await admin.query(`
        insert into peermock.reports (booking_id,reporter_id,subject_id,reason,created_at) values ($1,$2,$3,$4,$5)
      `, [await pastBooking(host, guest), guest, host, `Report ${index}`, index ? '2026-01-02T03:04:05Z' : '2026-01-03T00:00:00Z'])
    }
    const page = async (number: number) => store.adminData(reviewer, number)
    const pages = [await page(1), await page(2), await page(3)]
    assert.deepEqual(pages.map(({ reports, openReports }) => [reports.length, openReports]), [
      [size, { total: size * 2 + 1, page: 1, pages: 3 }],
      [size, { total: size * 2 + 1, page: 2, pages: 3 }],
      [1, { total: size * 2 + 1, page: 3, pages: 3 }],
    ])
    const ids = pages.flatMap(({ reports }) => reports.map(({ id }) => id))
    assert.equal(new Set(ids).size, size * 2 + 1)
    assert.deepEqual(ids.slice(0, -1), ids.slice(0, -1).sort())
    const [newest] = pages[2].reports
    assert.deepEqual([newest.reason, newest.created_at.toISOString()], ['Report 0', '2026-01-03T00:00:00.000Z'])

    Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-key' })
    let actor = guest
    t.mock.method(globalThis, 'fetch', async () => Response.json({ id: actor }))
    t.mock.method(headers, 'cookies', async () => {
      const session = { access_token: 'test', refresh_token: 'test', expires_at: Date.now() / 1000 + 3600, user: { id: actor } }
      return { getAll: () => [{ name: 'sb-127-auth-token', value: JSON.stringify(session) }] }
    })
    const resolve = async (to: RegExp) => {
      const form = new FormData()
      for (const [name, value] of Object.entries({ id: newest.id, page: '3', decision: 'resolve' })) form.set(name, value)
      await assert.rejects(moderate(form), (redirect: { digest?: string }) => {
        assert.match(redirect.digest?.split(';')[2] ?? '', to)
        return true
      })
    }
    const all = async () => (await admin.query('select * from peermock.reports where reporter_id=$1 order by id', [guest])).rows
    const before = await all()
    await resolve(/^\/admin\?reports=3&error=You%20don/)
    assert.deepEqual(await all(), before)
    actor = reviewer
    await resolve(/^\/admin\?reports=3&done=Report%20updated\.$/)
    const others = (rows: { id: string }[]) => rows.filter(({ id }) => id !== newest.id)
    const after = await all()
    assert.deepEqual(others(after), others(before))
    assert.ok(after.find(({ id }) => id === newest.id)!.resolved_at)
    const last = await page(3)
    assert.deepEqual([last.reports.length, last.openReports], [size, { total: size * 2, page: 2, pages: 2 }])
  })
})
