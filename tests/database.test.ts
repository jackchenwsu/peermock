import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { Client } from 'pg'
import { renderToStaticMarkup } from 'react-dom/server'
import { moderate, restoreAccess, suspendAccount } from '../app/actions'
import Admin from '../app/admin/page'
import { GET as downloadCalendar } from '../app/mock/[id]/calendar/route'
import { GET as readFeedback } from '../app/mock/[id]/feedback/route'
import MockPage from '../app/mock/[id]/page'
import { db } from '../lib/db'
import { outdatedAdmin } from '../lib/page-messages'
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
  const report = async (reporter: string, subject: string) => (await admin.query(`
    insert into peermock.reports (booking_id,reporter_id,subject_id,reason) select id,$1,$2,$3 from peermock.bookings limit 1 returning id
  `, [reporter, subject, randomUUID()])).rows[0].id as string
  const version = async (actor: string) => (await admin.query('select xmin::text as version from peermock.members where id=$1', [actor])).rows[0].version as string
  const resolve = (id: string) => admin.query('update peermock.reports set resolved_at=now() where id=$1', [id])
  const suspend = async (subject: string) => {
    const id = await report(reviewer, subject)
    await store.suspend(reviewer, subject, id, await version(subject))
    await resolve(id)
  }
  // Signs in as each sender in turn. Returns the page a form leads to, and the fields of a form on the admin page.
  const signIn = (t: TestContext) => {
    Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-key' })
    let actor: string = reviewer
    t.mock.method(globalThis, 'fetch', async () => Response.json({ id: actor }))
    t.mock.method(headers, 'cookies', async () => {
      const session = { access_token: 'test', refresh_token: 'test', expires_at: Date.now() / 1000 + 3600, user: { id: actor } }
      return { get: () => undefined, getAll: () => [{ name: 'sb-127-auth-token', value: JSON.stringify(session) }] }
    })
    const send = async (by: string, action: (form: FormData) => Promise<void>, fields: Record<string, string>) => {
      actor = by
      const form = new FormData()
      for (const [name, value] of Object.entries(fields)) form.set(name, value)
      let address = ''
      await assert.rejects(action(form), (redirect: { digest?: string }) => {
        address = decodeURIComponent(redirect.digest?.split(';')[2] ?? '')
        return true
      })
      return address
    }
    const shown = async (field: 'subject' | 'id', member: string): Promise<Record<string, string>> => {
      actor = reviewer
      const html = renderToStaticMarkup(await Admin({ searchParams: Promise.resolve({}) }))
      const form = html.match(/<form.*?<\/form>/gs)!.find((form) => form.includes(`name="${field}" value="${member}"`))
      assert.ok(form, 'the page has this form')
      return Object.fromEntries([...form.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)"/g)].map(([, name, value]) => [name, value]))
    }
    return { send, shown }
  }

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

  // A session from before sessions closed with their booking: its booking was canceled, but it has no withdrawn_at.
  // With a next guest, it also has a current booking.
  const reopened = async (host: string, guest: string, next?: string) => {
    const { rows: [{ id }] } = await admin.query<{ id: string }>(`
      insert into peermock.slots (host_id,kind,starts_at,topic,meeting_url) values ($1,'Coding',$2,'Trees','https://meet.example.test/earlier') returning id
    `, [host, startsAt])
    const { rows: [{ id: canceled }] } = await admin.query<{ id: string }>(`
      insert into peermock.bookings (slot_id,guest_id,canceled_at) values ($1,$2,now()) returning id
    `, [id, guest])
    const current = next && (await admin.query<{ id: string }>(`
      insert into peermock.bookings (slot_id,guest_id) values ($1,$2) returning id
    `, [id, next])).rows[0].id
    return { id, canceled, current: current ?? '' }
  }
  const mine = async (actor: string, id: string) => (await store.myBookings(actor, Date.now())).filter((entry) => entry.id === id)

  await t.test('a session closes when its guest cancels, and the host can publish at the same time', async () => {
    const assertClosed = async (id: string) => {
      for (const actor of [host, winner, loser]) {
        if ((await store.member(actor)).suspended) continue
        assert.deepEqual((await store.openSlots(actor, [])).filter((open) => open.id === id), [])
        await assert.rejects(store.claim(actor, id), /no longer available/)
      }
      assert.ok((await store.adminData(reviewer)).slots.every((upcoming) => upcoming.id !== id))
      const [entry] = await mine(host, id)
      assert.ok(entry.withdrawn_at && entry.canceled_at)
      assert.deepEqual([entry.booking_id, entry.partner], [null, null])
    }
    const publishAgain = async () => {
      await store.publish(host, slot)
      return (await store.openSlots(winner, [])).find(({ host_id }) => host_id === host)!.id
    }

    await assert.rejects(store.cancel(loser, slotId, booked), /belong to you/)
    await store.cancel(winner, slotId, booked)
    for (const actor of [winner, host]) assert.equal(await store.bookingDetail(actor, booked), undefined)
    await assertClosed(slotId)
    const jobs = await admin.query("select kind, count(*)::int as count from peermock.notifications where ref_id=$1 group by kind", [booked])
    assert.deepEqual(Object.fromEntries(jobs.rows.map(({kind, count}) => [kind, count])), {canceled: 2, confirmed: 2, reminder: 2})

    const second = await publishAgain()
    const replacement = await store.claim(loser, second)
    await assert.rejects(store.respond(loser, replacement, {outcome:'completed', note:'', version:''}), /after the session ends/)
    await store.respond(loser, replacement, {reason:'Possible profile impersonation'})
    assert.equal((await store.adminData(reviewer)).reports.length, 1)
    await suspend(loser)
    assert.equal(await store.bookingDetail(host, replacement), undefined)
    await assertClosed(second)

    const third = await publishAgain()
    await store.cancel(host, third, null)
    assert.equal((await mine(host, third))[0].canceled_at, null, 'nobody had booked it')
  })

  await t.test('completed sessions accept feedback visible only to the participants', async () => {
    await store.publish(host, {...slot, startsAt: new Date(Date.now() + 24 * 3600000)})
    const extra = (await store.openSlots(winner, [])).find(({ id }) => id !== slotId)!
    const confirmation = await store.claim(winner, extra.id)
    await admin.query("update peermock.slots set starts_at=now()-interval '2 hours' where id=$1", [extra.id])
    await store.respond(winner, confirmation, {outcome:'completed', note:'Good complexity explanation.', version:''})
    await store.respond(host, confirmation, {outcome:'completed', note:'Practice more examples.', version:''})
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
        const { id, canceled: old, current } = await reopened(owner, guestA, next)
        await refused(owner, id, old, changed)
        await refused(owner, id, null, changed)
        await refused(guestA, id, old, notYours)
        await store.cancel(owner, id, current)
        await assertRemoved(id, current)
      })
    }

    await t.test('described a booking whose guest then canceled', async () => {
      const id = await open()
      const booking = await store.claim(guestA, id)
      await store.cancel(guestA, id, booking)
      await assertRemoved(id, booking)
      for (const actor of [owner, guestA]) await refused(actor, id, booking, notYours)
      await assert.rejects(store.cancel(reviewer, id, null, true), notYours)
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
    // Starts both while the lock is held, so the first one listed also runs first.
    const race = async (...order: (() => Promise<unknown>)[]) => {
      await admin.query('select pg_advisory_lock(20261207, 1)')
      const attempts: Promise<PromiseSettledResult<unknown>[]>[] = []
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
      return late.reason.message as string
    }
    for (const first of ['claim', 'removal']) {
      await t.test(`a removal racing a claim, ${first} first`, async () => {
        const id = await open()
        const run = { claim: () => store.claim(guestA, id), removal: () => store.cancel(owner, id, null) }
        const error = await (first === 'claim' ? race(run.claim, run.removal) : race(run.removal, run.claim))
        const { slot, bookings, notifications } = await state(id)
        if (first === 'claim') {
          assert.equal(error, changed.message)
          assert.equal(slot.withdrawn_at, null)
          assert.equal(bookings.length, 1)
          assert.equal(bookings[0].canceled_at, null)
          assert.ok(notifications.every(({ kind }) => kind !== 'canceled'))
          await store.cancel(owner, id, bookings[0].id)
        } else {
          assert.match(error, /no longer available/)
          assert.ok(slot.withdrawn_at)
          assert.deepEqual([bookings, notifications], [[], []])
        }
      })
    }
    for (const [name, other, cancelFirst, error] of [
      ['the host removing the session', 'removal', true, notYours],
      ['the host removing the session', 'removal', false, notYours],
      ['another member booking', 'claim', true, /no longer available/],
      ['the same request again', 'repeat', true, notYours],
    ] as const) {
      await t.test(`a guest canceling and ${name}, ${cancelFirst ? 'cancellation' : other} first`, async () => {
        const id = await open()
        const booking = await store.claim(guestA, id)
        const cancel = () => store.cancel(guestA, id, booking)
        const run = { removal: () => store.cancel(owner, id, booking), claim: () => store.claim(guestB, id), repeat: cancel }[other]
        assert.match(await (cancelFirst ? race(cancel, run) : race(run, cancel)), error)
        await assertRemoved(id, booking)
        assert.equal((await state(id)).bookings.length, 1)
      })
    }

    await t.test('another member booking just before the guest cancels', async () => {
      const id = await open()
      const booking = await store.claim(guestA, id)
      await admin.query('select pg_advisory_lock(20261207, 1)')
      const claim = assert.rejects(store.claim(guestB, id), /no longer available/)
      await waiting(1)
      const cancel = store.cancel(guestA, id, booking)
      await waiting(2)
      await admin.query('select pg_advisory_unlock(20261207, 1)')
      await Promise.all([claim, cancel])
      await assertRemoved(id, booking)
    })
  })

  await t.test('a session that was open again after a cancellation', async (t) => {
    const add = async () => {
      const actor = randomUUID()
      await admin.query('insert into auth.users (id,email) values ($1,$2)', [actor, `${actor}@example.test`])
      await admin.query("insert into peermock.members (id,nickname,approved_at) values ($1,'Member',now())", [actor])
      return actor
    }
    const [owner, guest, next, other] = [await add(), await add(), await add(), await add()]
    const listed = async (id: string) => [
      (await store.openSlots(other, [])).some((open) => open.id === id),
      (await store.adminData(reviewer)).slots.some((upcoming) => upcoming.id === id),
    ]

    await t.test('is closed while nobody has booked it', async () => {
      const { id } = await reopened(owner, guest)
      assert.deepEqual(await listed(id), [false, false])
      for (const actor of [guest, other, owner]) await assert.rejects(store.claim(actor, id), /no longer available/)
      await assert.rejects(store.cancel(owner, id, null), /was canceled/)
      const [entry] = await mine(owner, id)
      assert.deepEqual([Boolean(entry.canceled_at), entry.withdrawn_at, entry.booking_id], [true, null, null])
      await store.publish(owner, slot)
      const again = (await store.openSlots(other, [])).find(({ host_id }) => host_id === owner)!.id
      await store.cancel(owner, again, null)
    })

    await t.test('keeps a newer booking until that one is canceled', async () => {
      const { id, current } = await reopened(owner, guest, next)
      assert.deepEqual(await listed(id), [false, true])
      for (const actor of [owner, next]) {
        assert.equal((await store.bookingDetail(actor, current)).meeting_url, 'https://meet.example.test/earlier')
        assert.deepEqual((await mine(actor, id)).map((entry) => [entry.booking_id, entry.canceled_at]), [[current, null]])
        await assert.rejects(store.publish(actor, slot), /already have a session or booking/)
      }
      assert.equal(await store.claim(next, id), current)
      await assert.rejects(store.claim(guest, id), /no longer available/)
      await store.cancel(next, id, current)
      assert.deepEqual(await listed(id), [false, false])
      assert.ok((await mine(owner, id))[0].withdrawn_at)
    })
  })

  await t.test('the cancellation email tells an active host that the session is closed', async (t) => {
    const add = async () => {
      const actor = randomUUID()
      await admin.query('insert into auth.users (id,email) values ($1,$2)', [actor, `${actor}@example.test`])
      await admin.query("insert into peermock.members (id,nickname,approved_at) values ($1,'Member',now())", [actor])
      return actor
    }
    const sent = new Map<string, string>()
    t.mock.method(globalThis, 'fetch', async (_input: string, init: RequestInit) => {
      const { to, subject, text } = JSON.parse(String(init.body))
      if (subject === 'PeerMock session canceled') sent.set(to.split('@')[0], text)
      return new Response(null, { status: 200 })
    })
    const end = ' Sign in to view details:\nhttps://peermock.example.test/community?tab=mine'
    const plain = 'PeerMock session canceled.' + end
    const closed = 'PeerMock session canceled. The booking was canceled, so this session is closed. '
      + 'You can publish a new session with a new meeting link.' + end
    const book = async (host: string, guest: string) => {
      await store.publish(host, slot)
      const id = (await store.openSlots(guest, [])).find(({ host_id }) => host_id === host)!.id
      return { id, booking: await store.claim(guest, id) }
    }
    for (const [name, act, hostText] of [
      ['the guest cancels', async (host: string, guest: string) => {
        const { id, booking } = await book(host, guest)
        await store.cancel(guest, id, booking)
      }, closed],
      ['the guest is suspended', async (host: string, guest: string) => {
        await book(host, guest)
        await suspend(guest)
      }, closed],
      ['the host is suspended', async (host: string, guest: string) => {
        await book(host, guest)
        await suspend(host)
      }, plain],
      ['the session has a newer booking', async (host: string, guest: string) => {
        const { canceled } = await reopened(host, guest, await add())
        await admin.query("insert into peermock.notifications (member_id,ref_id,kind) values ($1,$3,'canceled'),($2,$3,'canceled')", [host, guest, canceled])
      }, plain],
    ] as const) {
      await t.test(name, async () => {
        const [host, guest] = [await add(), await add()]
        await act(host, guest)
        await admin.query("update peermock.notifications set done_at=now() where member_id<>all($1::uuid[]) and done_at is null", [[host, guest]])
        const response = await sendNotifications(new Request('http://localhost/api/cron', { headers: { authorization: 'Bearer test-cron' } }))
        assert.equal(response.status, 200)
        assert.deepEqual([sent.get(host), sent.get(guest)], [hostText, plain])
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
      const page = await MockPage({ params }).then((content) => {
        const html = renderToStaticMarkup(content)
        if (!html.includes('<h1>Session canceled</h1>')) return 'details'
        return html.includes('this session is closed. You can publish a new session') ? 'closed'
          : html.includes('has a newer booking') ? 'rebooked' : 'canceled'
      }, (error: { digest?: string }) => {
        assert.equal(error.digest, 'NEXT_HTTP_ERROR_FALLBACK;404')
        return '404'
      })
      assert.equal(calendar, page === 'details' ? 200 : 404)
      const feedback = await readFeedback(new Request('http://127.0.0.1/'), { params })
      assert.deepEqual([feedback.status, feedback.headers.get('Cache-Control'), feedback.ok && await feedback.json()],
        page === 'details' ? [200, 'private, no-store', { member: viewer, outcome: '', note: '', version: '0' }] : [404, 'private, no-store', false])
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

    await t.test('the guest canceled', async () => {
      const { id, booking } = await book()
      await expectSeen(booking, [[owner, 'details'], [guest, 'details'], [next, '404']])
      await store.cancel(guest, id, booking)
      await expectSeen(booking, [[owner, 'closed'], [guest, 'canceled'], [next, '404']])
      for (const participant of [owner, guest]) {
        await assert.rejects(store.respond(participant, booking, { reason: 'No link' }), /no longer available/)
        await assert.rejects(store.respond(participant, booking, { outcome: 'completed', note: '', version: '' }), /no longer available/)
      }
      await admin.query("update peermock.slots set starts_at=now()-interval '2 hours' where id=$1", [id])
      await expectSeen(booking, [[owner, 'closed'], [guest, 'canceled'], [next, '404']])
      // Links use the booking's ID, never the session's.
      await expectSeen(id, [[owner, '404'], [guest, '404'], [next, '404']])
    })

    await t.test('the session has a newer booking, then the host removed it', async () => {
      const { id, canceled, current } = await reopened(owner, guest, next)
      await expectSeen(canceled, [[owner, 'rebooked'], [guest, 'canceled'], [next, '404']])
      await expectSeen(current, [[owner, 'details'], [next, 'details'], [guest, '404']])
      await store.cancel(owner, id, current)
      await expectSeen(canceled, [[owner, 'closed'], [guest, 'canceled'], [next, '404']])
      await expectSeen(current, [[owner, 'closed'], [next, 'canceled'], [guest, '404']])
    })

    await t.test('the session was open again and nobody booked it', async () => {
      const { canceled } = await reopened(owner, guest)
      await expectSeen(canceled, [[owner, 'closed'], [guest, 'canceled'], [next, '404']])
    })

    await t.test('an admin removed it', async () => {
      const { id, booking } = await book()
      await store.cancel(reviewer, id, null, true)
      await expectSeen(booking, [[owner, 'closed'], [guest, 'canceled']])
    })

    await t.test('the session is withdrawn but its booking was not marked', async () => {
      const { id, booking } = await book()
      await admin.query('update peermock.slots set withdrawn_at=now() where id=$1', [id])
      await expectSeen(booking, [[owner, 'closed'], [guest, 'canceled']])
    })

    for (const role of ['host', 'guest']) {
      await t.test(`the ${role} was suspended`, async () => {
        const suspended = await add()
        const { booking } = await (role === 'host' ? book(suspended) : book(owner, suspended))
        const past = await pastBooking(owner, suspended)
        await suspend(suspended)
        await expectSeen(booking, [[suspended, '404'], role === 'host' ? [guest, 'canceled'] : [owner, 'closed']])
        await expectSeen(past, [[suspended, '404'], [owner, 'details']])
      })
    }

    await t.test('the ID is unknown or malformed', async () => {
      for (const id of [randomUUID(), 'not-an-id']) await expectSeen(id, [[owner, '404'], [guest, '404']])
    })
  })

  await t.test('my sessions always lists every upcoming and in-progress session', async (t) => {
    const minute = 60_000
    const now = Date.now()
    type Kind = 'open' | 'booked' | 'withdrawn' | 'canceled' | 'canceled earlier'
    // Adds sessions one minute apart, the first of them starting the given minutes from now.
    // Topics are the name and a number. A session canceled earlier has no withdrawn_at, as before sessions closed with their booking.
    const add = async (host: string, guest: string, name: string, kind: Kind, from: number, count = 1) => {
      await admin.query(`
        with slot as (
          insert into peermock.slots (host_id,kind,starts_at,topic,meeting_url,withdrawn_at)
          select $1,'Coding',$3::timestamptz+n*interval '1 minute',$4||' '||n,'https://meet.example.test/many',
            case when $5 in ('withdrawn','canceled') then now() end
          from generate_series(0,$6::int-1) n returning id
        ) insert into peermock.bookings (slot_id,guest_id,canceled_at)
        select id,$2,case when $5<>'booked' then now() end from slot where $5 not in ('open','withdrawn')
      `, [host, guest, new Date(now + from * minute), name, kind, count])
    }
    const topics = async (actor: string) => (await store.myBookings(actor, now)).map(({ topic }) => topic)
    // The names in the order of the list, latest start first.
    const latestFirst = (name: string, count: number, from = 0) => Array.from({ length: count }, (_, n) => `${name} ${from + count - 1 - n}`)
    const nearest = async (host: string, guest: string) => {
      await add(host, guest, 'in progress', 'booked', -30)
      await add(host, guest, 'soon', 'booked', 60)
    }

    await t.test('with more than 100 later booked sessions', async () => {
      const [host, guest] = await pair()
      await nearest(host, guest)
      await add(host, guest, 'later', 'booked', 1440, 101)
      await add(host, guest, 'ended', 'booked', -1440)
      for (const actor of [host, guest]) {
        assert.deepEqual(await topics(actor), [...latestFirst('later', 101), 'soon 0', 'in progress 0', 'ended 0'])
      }
    })

    for (const kind of ['canceled', 'canceled earlier'] as const) {
      await t.test(`with more than 100 later sessions ${kind}`, async () => {
        const [host, guest] = await pair()
        await nearest(host, guest)
        await add(host, guest, 'later', kind, 1440, 101)
        for (const actor of [host, guest]) {
          assert.deepEqual(await topics(actor), [...latestFirst('later', 100, 1), 'soon 0', 'in progress 0'])
        }
      })
    }

    await t.test('while past and canceled ones share a limit of 100, latest start first', async () => {
      const [host, guest] = await pair()
      await add(host, guest, 'waiting', 'open', 60)
      await add(host, guest, 'removed', 'withdrawn', 1440, 40)
      await add(host, guest, 'canceled', 'canceled', -1440, 30)
      await add(host, guest, 'ended', 'booked', -2880, 40)
      assert.deepEqual(await topics(host), [
        ...latestFirst('removed', 40), 'waiting 0', ...latestFirst('canceled', 30), ...latestFirst('ended', 30, 10),
      ])
      assert.deepEqual(await topics(guest), [...latestFirst('canceled', 30), ...latestFirst('ended', 40)])
    })

    await t.test('until exactly 60 minutes after the start', async () => {
      const [host, guest] = await pair()
      await add(host, guest, 'last moment', 'booked', -60 + 1 / minute)
      await add(host, guest, 'just ended', 'booked', -60)
      await add(host, guest, 'later', 'canceled', 1440, 100)
      for (const actor of [host, guest]) assert.deepEqual(await topics(actor), [...latestFirst('later', 100), 'last moment 0'])
    })

    await t.test('and nothing that belongs to other members', async () => {
      const [[host, guest], [viewer, partner]] = [await pair(), await pair()]
      for (const [index, kind] of (['open', 'booked', 'withdrawn', 'canceled', 'canceled earlier'] as const).entries()) {
        await add(host, guest, `future ${kind}`, kind, 1440 * (index + 1))
        await add(host, guest, `past ${kind}`, kind, -1440 * (index + 1))
      }
      assert.deepEqual(await topics(viewer), [])
      await add(viewer, partner, 'hosting', 'booked', 120)
      await add(partner, viewer, 'visiting', 'booked', 60)
      assert.deepEqual(await topics(viewer), ['hosting 0', 'visiting 0'])
      assert.deepEqual(await topics(guest), [
        'future canceled earlier 0', 'future canceled 0', 'future booked 0', 'past booked 0', 'past canceled 0', 'past canceled earlier 0',
      ])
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

  await t.test('feedback is replaced only by its author’s save that started from the stored version', async (t) => {
    const [host, guest] = await pair()
    const booking = await pastBooking(host, guest)
    const save = (note: string, version: string, actor = guest) => store.respond(actor, booking, { outcome: 'completed', note, version })
    const seen = async (actor = guest) => {
      const { outcome, note, version } = await store.bookingDetail(actor, booking)
      return { outcome, note, version }
    }
    // The version a save returns is the one the page shows.
    const savedAs = async (result: Awaited<ReturnType<typeof store.respond>>) => {
      const now = await seen()
      assert.deepEqual(result, { saved: now.version })
      return { ...now, version: now.version! }
    }
    assert.deepEqual(await seen(), { outcome: null, note: null, version: null })
    const { version: first, ...firstContent } = await savedAs(await save('First', '0'))
    assert.deepEqual(firstContent, { outcome: 'completed', note: 'First' })

    // A retry after a lost answer still has the old version. It is not a conflict, and it writes nothing.
    assert.deepEqual(await save('First', '0'), { saved: first })
    // Nor does it replace anything when the version is unknown.
    assert.deepEqual(await save('First', ''), { saved: first })
    const kept = { stored: { ...firstContent, version: first } }
    for (const version of ['0', '']) assert.deepEqual(await save('Other', version), kept)
    assert.deepEqual(await store.respond(guest, booking, { outcome: 'no_show', note: 'First', version: '0' }), kept)
    assert.deepEqual(await seen(), kept.stored)

    // A late request from before "First" was saved again must not count as newer.
    const again = await savedAs(await save('First', first))
    assert.notEqual(again.version, first)
    assert.deepEqual(await save('Late', first), { stored: again })
    assert.deepEqual(await seen(), again)

    // The partner's own feedback is separate.
    const other = await save('From the host', '0', host)
    assert.deepEqual(other, { saved: (await seen(host)).version })
    assert.deepEqual(await seen(), again)

    await t.test('also when two saves arrive together', async () => {
      const results = await Promise.all([save('Tab one', again.version!), save('Tab two', again.version!)])
      const now = await seen()
      const [refused, ...rest] = results.filter((result) => typeof result === 'object' && 'stored' in result)
      assert.deepEqual([refused, rest], [{ stored: now }, []])
      assert.equal(now.note, results[0] === refused ? 'Tab two' : 'Tab one')
      assert.deepEqual(results.find((result) => result !== refused), { saved: now.version })
    })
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

  await t.test('restoring access brings back no session, and only admins can do it or see the list', async (t) => {
    const add = async (nickname: string, isAdmin = false) => {
      const actor = randomUUID()
      await admin.query('insert into auth.users (id,email) values ($1,$2)', [actor, `${actor}@example.test`])
      await admin.query(`insert into peermock.members (id,admin,nickname,approved_at,company,title) values ($1,$2,$3,now(),'Example','Engineer')`, [actor, isAdmin, nickname])
      return actor
    }
    await admin.query('update peermock.members set suspended=false where suspended')
    assert.deepEqual((await store.adminData(reviewer)).suspended, [])

    const [member, partner] = [await add('Robin'), await add('Casey')]
    const at = (hours: number) => ({ ...slot, startsAt: new Date(Date.now() + hours * 3600000) })
    const publish = async (host: string, hours: number) => {
      await store.publish(host, at(hours))
      return (await store.openSlots(reviewer, [])).find(({ host_id, starts_at }) => host_id === host && Math.abs(starts_at.getTime() - at(hours).startsAt.getTime()) < 60000)!.id
    }
    const [unbooked, hosted, attended] = [await publish(member, 30), await publish(member, 40), await publish(partner, 50)]
    const bookings = [await store.claim(partner, hosted), await store.claim(member, attended)]
    const sessions = async () => ({
      slots: (await admin.query('select * from peermock.slots where id=any($1) order by id', [[unbooked, hosted, attended]])).rows,
      bookings: (await admin.query('select * from peermock.bookings where id=any($1) order by id', [bookings])).rows,
      notifications: (await admin.query('select * from peermock.notifications where member_id=any($1) order by id', [[member, partner]])).rows,
    })
    await suspend(member)
    const canceled = await sessions()
    assert.ok(canceled.slots.every(({ withdrawn_at }) => withdrawn_at) && canceled.bookings.every(({ canceled_at }) => canceled_at))

    const { suspended } = await store.adminData(reviewer)
    assert.deepEqual(suspended, [{ id: member, nickname: 'Robin', company: 'Example', title: 'Engineer', version: await version(member), total: 1, page: 1 }])

    const { send, shown } = signIn(t)
    const card = await shown('id', member)
    const restore = async (by: string, expected: string) => assert.equal(await send(by, restoreAccess, card), expected)
    const formerAdmin = await add('Former', true)
    await admin.query('update peermock.members set suspended=true where id=$1', [formerAdmin])
    for (const other of [partner, pending, outsider, member, formerAdmin]) {
      await assert.rejects(store.adminData(other), /permission to perform/)
      await restore(other, '/admin?error=You don’t have permission to perform this action.')
    }
    assert.equal((await store.member(member)).suspended, true)

    const before = await store.member(member)
    await restore(reviewer, '/admin?done=Access restored.')
    assert.deepEqual(await store.member(member), { ...before, suspended: false })
    assert.deepEqual(await sessions(), canceled, 'nothing comes back and nobody is emailed')
    assert.ok((await store.openSlots(partner, [])).every(({ id }) => ![unbooked, hosted, attended].includes(id)))
    for (const booking of bookings) assert.equal(await store.bookingDetail(member, booking), undefined)
    await publish(member, 30)

    // Admin accounts are never suspended here, so they are not restored here either.
    assert.deepEqual((await store.adminData(reviewer)).suspended, [])
    await assert.rejects(store.restore(reviewer, formerAdmin, await version(formerAdmin)), /Record not found/)
  })

  await t.test('suspending and restoring apply only to what the page showed', async (t) => {
    const { send, shown } = signIn(t)
    const outdated = `/admin?error=${outdatedAdmin}`
    const add = async (nickname: string) => {
      const actor = randomUUID()
      await admin.query('insert into auth.users (id,email) values ($1,$2)', [actor, `${actor}@example.test`])
      await admin.query('insert into peermock.members (id,nickname,approved_at) values ($1,$2,now())', [actor, nickname])
      return actor
    }
    const setup = async () => {
      await admin.query('update peermock.reports set resolved_at=now() where resolved_at is null')
      const [member, partner] = [await add('Robin'), await add('Casey')]
      return { member, partner, reported: await report(partner, member) }
    }
    const book = async (host: string, guest: string, hours: number) => {
      await store.publish(host, { ...slot, startsAt: new Date(Date.now() + hours * 3600000) })
      return store.claim(guest, (await store.openSlots(guest, [])).find(({ host_id }) => host_id === host)!.id)
    }
    const everything = async () => Object.fromEntries(await Promise.all(['members', 'reports', 'slots', 'bookings', 'notifications'].map(
      async (table) => [table, (await admin.query(`select * from peermock.${table} order by id`)).rows])))
    const unchanged = async (action: typeof suspendAccount, fields: Record<string, string>) => {
      const before = await everything()
      assert.equal(await send(reviewer, action, fields), outdated)
      assert.deepEqual(await everything(), before)
    }
    const suspended = async (member: string) => (await store.member(member)).suspended
    const suspendNow = async (member: string) => assert.equal(await send(reviewer, suspendAccount, await shown('subject', member)), '/admin?done=Account suspended.')
    const restoreNow = async (member: string) => assert.equal(await send(reviewer, restoreAccess, await shown('id', member)), '/admin?done=Access restored.')

    await t.test('a page from an earlier suspension cannot restore after a later one', async () => {
      const { member } = await setup()
      await suspendNow(member)
      const earlier = await shown('id', member)
      await restoreNow(member)
      await suspendNow(member)
      await unchanged(restoreAccess, earlier)
      assert.equal(await suspended(member), true)
      await restoreNow(member)
      assert.equal(await suspended(member), false)
    })

    await t.test('a page from before a suspension cannot suspend after access was restored', async () => {
      const { member, partner } = await setup()
      const earlier = await shown('subject', member)
      await suspendNow(member)
      await restoreNow(member)
      const bookings = [await book(member, partner, 30), await book(partner, member, 40)]
      await unchanged(suspendAccount, earlier)
      assert.equal(await suspended(member), false)
      for (const booking of bookings) assert.ok(await store.bookingDetail(member, booking))
    })

    await t.test('a page sent twice changes nothing the second time', async () => {
      const { member } = await setup()
      for (const [action, field] of [[suspendAccount, 'subject'], [restoreAccess, 'id']] as const) {
        const fields = await shown(field, member)
        assert.ok((await send(reviewer, action, fields)).startsWith('/admin?done='))
        await unchanged(action, fields)
      }
    })

    await t.test('sessions, bookings and reports since the page was opened do not stop a suspension', async () => {
      const { member, partner } = await setup()
      const fields = await shown('subject', member)
      const booking = await book(member, partner, 30)
      await store.respond(member, await book(partner, member, 40), { reason: 'No link.' })
      assert.equal(await send(reviewer, suspendAccount, fields), '/admin?done=Account suspended.')
      assert.equal(await suspended(member), true)
      assert.equal(await store.bookingDetail(partner, booking), undefined)
    })

    await t.test('suspending needs an open report about this member', async () => {
      const { member, partner, reported } = await setup()
      await book(member, partner, 30)
      const fields = await shown('subject', member)
      assert.equal(await send(partner, suspendAccount, fields), '/admin?error=You don’t have permission to perform this action.')
      assert.equal(await suspended(member), false)
      const { report: omitted, ...withoutReport } = fields
      assert.equal(omitted, reported)
      for (const other of [await report(member, partner), randomUUID(), 'not-an-id', '']) await unchanged(suspendAccount, { ...fields, report: other })
      await unchanged(suspendAccount, withoutReport)
      await resolve(reported)
      await unchanged(suspendAccount, fields)
    })

    await t.test('a missing or malformed version or member changes nothing', async () => {
      const { member, partner } = await setup()
      await book(member, partner, 30)
      const each = async (action: typeof suspendAccount, fields: Record<string, string>, id: string) => {
        for (const name of ['version', id]) {
          for (const value of ['', '0', 'not-an-id', randomUUID()]) await unchanged(action, { ...fields, [name]: value })
          await unchanged(action, Object.fromEntries(Object.entries(fields).filter(([key]) => key !== name)))
        }
      }
      await each(suspendAccount, await shown('subject', member), 'subject')
      await suspendNow(member)
      await each(restoreAccess, await shown('id', member), 'id')
    })
  })

  await t.test('admins can page through every suspended member', async () => {
    await admin.query('update peermock.members set suspended=false where suspended')
    const size = store.suspendedPerPage
    for (let index = 0; index <= size; index++) {
      const actor = randomUUID()
      await admin.query('insert into auth.users (id,email) values ($1,$2)', [actor, `${actor}@example.test`])
      await admin.query('insert into peermock.members (id,nickname,approved_at,suspended) values ($1,$2,now(),true)', [actor, index % 2 ? 'casey' : 'Blair'])
    }
    const [first, last] = [await store.adminData(reviewer, 1, 1), await store.adminData(reviewer, 1, 9)]
    assert.deepEqual([first.suspended.length, first.suspendedMembers], [size, { total: size + 1, page: 1, pages: 2 }])
    assert.deepEqual([last.suspended.length, last.suspendedMembers], [1, { total: size + 1, page: 2, pages: 2 }])
    const all = [...first.suspended, ...last.suspended]
    assert.equal(new Set(all.map(({ id }) => id)).size, size + 1)
    assert.deepEqual(all.map(({ nickname }) => nickname), all.map(({ nickname }) => nickname).sort())
    await store.restore(reviewer, last.suspended[0].id, last.suspended[0].version)
    const { suspendedMembers } = await store.adminData(reviewer, 1, 2)
    assert.deepEqual(suspendedMembers, { total: size, page: 1, pages: 1 })
  })
})
