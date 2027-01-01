import type { PoolClient } from 'pg'
import { db, transaction } from './db'
import { InputError, isId, type Kind } from './domain'
import { outdatedAdmin, profileTaken } from './page-messages'

export type Member = {
  id: string
  admin: boolean
  suspended: boolean
  nickname: string
  preferences: Kind[]
  approved_at: Date | null
  linkedin: string | null
  company: string | null
  title: string | null
}
export type Application = {
  id: string
  member_id: string
  nickname: string
  linkedin: string
  company: string
  title: string
  status: 'pending' | 'changes' | 'approved'
  submitted_at: Date
  reason: string | null
}
export type Slot = {
  id: string
  host_id: string
  nickname: string
  kind: Kind
  topic: string
  starts_at: Date
}
export type Booking = Slot & {
  booking_id: string | null
  canceled_at: Date | null
  withdrawn_at: Date | null
  partner: string | null
}
export type Detail = Pick<Booking, 'id' | 'host_id' | 'kind' | 'topic' | 'starts_at' | 'booking_id' | 'partner'> & {
  company: string
  title: string
  approved_at: Date
  meeting_url: string
  outcome: string | null
  note: string | null
  version: string | null
  partner_outcome: string | null
  partner_note: string | null
}

export type Feedback = { outcome: string; note: string; version: string }

export async function member(actor: string, client: PoolClient | ReturnType<typeof db> = db()) {
  return (await client.query<Member>('select * from peermock.members where id=$1', [actor])).rows[0]
}

export async function requireMember(actor: string, client?: PoolClient, admin = false) {
  const current = await member(actor, client)
  if (!current?.approved_at || current.suspended || (admin && !current.admin)) {
    throw new InputError('You don’t have permission to perform this action.')
  }
  return current
}

export async function latestApplication(actor: string) {
  return (await db().query<Application>(`
    select * from peermock.applications where member_id=$1 order by submitted_at desc, id limit 1
  `, [actor])).rows[0]
}

export async function submitApplication(actor: string, profile: {
  nickname: string; preferences: Kind[]; linkedin: string; company: string; title: string; digest?: string
}) {
  await transaction(async (client) => {
    const current = await member(actor, client)
    if (current?.suspended) throw new InputError('This member account is suspended.')
    if (!current) {
      const invite = await client.query('select 1 from peermock.invite where digest=$1', [profile.digest])
      if (!invite.rowCount) throw new InputError('That invite code is invalid or has been rotated. Enter the current code.')
    }
    const pending = await client.query('select 1 from peermock.applications where member_id=$1 and status=\'pending\'', [actor])
    if (pending.rowCount) throw new InputError('You already have an application under review.')
    const taken = await client.query(`
      select 1 from peermock.members where linkedin=$1 and id<>$2
      union all
      select 1 from peermock.applications where linkedin=$1 and member_id<>$2 and status='pending'
    `, [profile.linkedin, actor])
    if (taken.rowCount) throw new InputError(profileTaken)
    await client.query(`
      insert into peermock.members (id,nickname,preferences) values ($1,$2,$3)
      on conflict (id) do update set nickname=excluded.nickname, preferences=excluded.preferences
    `, [actor, profile.nickname, profile.preferences])
    if (current?.linkedin === profile.linkedin && current.company === profile.company && current.title === profile.title) return
    await client.query(`
      insert into peermock.applications (member_id,linkedin,company,title) values ($1,$2,$3,$4)
    `, [actor, profile.linkedin, profile.company, profile.title])
  })
}

export async function review(actor: string, applicationId: string, approve: boolean, reason: string) {
  await transaction(async (client) => {
    await requireMember(actor, client, true)
    const { rows: [item] } = await client.query<Application>(`
      select a.* from peermock.applications a join peermock.members m on m.id=a.member_id
      where a.id=$1 and a.status='pending' and not m.suspended
    `, [applicationId])
    if (!item) throw new InputError('This application has already been handled or the account is suspended.')
    if (approve) {
      await client.query(`
        update peermock.members set linkedin=$2, company=$3, title=$4, approved_at=now() where id=$1
      `, [item.member_id, item.linkedin, item.company, item.title])
    }
    const status = approve ? 'approved' : 'changes'
    await client.query(`
      update peermock.applications set status=$2, reviewed_by=$3, reviewed_at=now(), reason=$4 where id=$1
    `, [applicationId, status, actor, reason || null])
    await enqueue(client, [item.member_id], applicationId, status)
  })
}

// A session closes when it is removed or when its booking is canceled, and it does not open again.
// The bookings alone decide the second case, so it also holds for a session without withdrawn_at.
// An earlier canceled booking never closes a session that has a current one. For queries that call peermock.slots s.
export const notClosed = `s.withdrawn_at is null and (
  exists (select 1 from peermock.bookings c where c.slot_id=s.id and c.canceled_at is null)
  or not exists (select 1 from peermock.bookings c where c.slot_id=s.id)
)`

export async function openSlots(actor: string, filters: Kind[]) {
  await requireMember(actor)
  return (await db().query<Slot>(`
    select s.id,s.host_id,s.kind,s.topic,s.starts_at,m.nickname from peermock.slots s
    join peermock.members m on m.id=s.host_id
    where not m.suspended and s.withdrawn_at is null and s.starts_at>clock_timestamp()
      and (cardinality($1::text[])=0 or s.kind=any($1))
      and not exists (select 1 from peermock.bookings b where b.slot_id=s.id)
    order by s.starts_at limit 100
  `, [filters])).rows
}

async function checkAvailability(client: PoolClient, actor: string, startsAt: Date) {
  const result = await client.query(`
    select 1 from peermock.slots s
    where ${notClosed} and s.starts_at < $2::timestamptz + interval '1 hour'
      and s.starts_at > $2::timestamptz - interval '1 hour'
      and (s.host_id=$1 or exists (
        select 1 from peermock.bookings b where b.slot_id=s.id and b.guest_id=$1 and b.canceled_at is null
      )) limit 1
  `, [actor, startsAt])
  if (result.rowCount) throw new InputError('You already have a session or booking at this time.')
}

export async function publish(actor: string, slot: {kind: Kind; startsAt: Date; topic: string; meeting: string}) {
  await transaction(async (client) => {
    await requireMember(actor, client)
    if (slot.startsAt.getTime() <= Date.now()) throw new InputError('Choose a future time.')
    await checkAvailability(client, actor, slot.startsAt)
    await client.query(`
      insert into peermock.slots (host_id,kind,starts_at,topic,meeting_url) values ($1,$2,$3,$4,$5)
    `, [actor, slot.kind, slot.startsAt, slot.topic, slot.meeting])
  })
}

async function enqueue(client: PoolClient, recipients: string[], ref: string, kind: string, due?: Date) {
  await client.query(`
    insert into peermock.notifications (member_id,ref_id,kind,due_at)
    select unnest($1::uuid[]), $2, $3, coalesce($4,now()) on conflict do nothing
  `, [recipients, ref, kind, due])
}

export async function claim(actor: string, slotId: string) {
  return transaction(async (client) => {
    await requireMember(actor, client)
    const { rows: [slot] } = await client.query<Slot & { booking_id: string | null; guest_id: string | null }>(`
      select s.id,s.host_id,s.starts_at,b.id as booking_id,b.guest_id from peermock.slots s
      join peermock.members m on m.id=s.host_id
      left join peermock.bookings b on b.slot_id=s.id and b.canceled_at is null
      where s.id=$1 and ${notClosed} and s.starts_at>clock_timestamp() and not m.suspended
    `, [slotId])
    if (slot?.booking_id && slot.guest_id === actor) return slot.booking_id
    if (!slot || slot.booking_id) throw new InputError('This session is no longer available.')
    if (slot.host_id === actor) throw new InputError('You can’t book your own session.')
    await checkAvailability(client, actor, slot.starts_at)
    const { rows: [booking] } = await client.query<{id: string}>(`
      insert into peermock.bookings (slot_id, guest_id) values ($1,$2) returning id
    `, [slotId, actor])
    const participants = [actor, slot.host_id]
    await enqueue(client, participants, booking.id, 'confirmed')
    const reminder = new Date(slot.starts_at.getTime() - 3600000)
    if (reminder.getTime() > Date.now()) await enqueue(client, participants, booking.id, 'reminder', reminder)
    return booking.id
  })
}

// The session closes with its booking, whoever cancels it.
async function cancelBooking(client: PoolClient, bookingId: string, host: string, guest: string) {
  await client.query(`
    with booking as (update peermock.bookings set canceled_at=now() where id=$1 returning slot_id)
    update peermock.slots s set withdrawn_at=now() from booking where s.id=booking.slot_id and s.withdrawn_at is null
  `, [bookingId])
  await enqueue(client, [host, guest], bookingId, 'canceled')
}

export async function cancel(actor: string, slotId: string, bookingId: string | null, asAdmin = false) {
  await transaction(async (client) => {
    await requireMember(actor, client, asAdmin)
    const { rows: [slot] } = await client.query<Slot & { booking_id: string | null; guest_id: string | null }>(`
      select s.id,s.host_id,b.id as booking_id,b.guest_id from peermock.slots s
      left join peermock.bookings b on b.slot_id=s.id and b.canceled_at is null
      where s.id=$1 and ${notClosed} and s.starts_at>clock_timestamp()
    `, [slotId])
    if (!slot || (!asAdmin && slot.host_id !== actor && (slot.guest_id !== actor || slot.booking_id !== bookingId))) {
      throw new InputError('This session has started, was canceled, or doesn’t belong to you.')
    }
    // Removing a session also cancels its booking, so the host must have been shown that one.
    if (!asAdmin && slot.host_id === actor && slot.booking_id && slot.booking_id !== bookingId) {
      throw new InputError('This session changed since you opened the page. Check the details and confirm again.')
    }
    if (slot.booking_id && slot.guest_id) await cancelBooking(client, slot.booking_id, slot.host_id, slot.guest_id)
    else await client.query('update peermock.slots set withdrawn_at=now() where id=$1', [slotId])
  })
}

// Upcoming and in-progress sessions are never cut off. Past and canceled ones share a limit, latest start first.
// The caller passes its own reading of the clock, so both agree on which sessions have ended.
export async function myBookings(actor: string, now: number) {
  await requireMember(actor)
  const current = `withdrawn_at is null and canceled_at is null and starts_at > $2::timestamptz - interval '1 hour'`
  // Without a current booking, the host's entry carries the time the last one was canceled.
  return (await db().query<Booking>(`
    with entries as (
      select s.id,s.host_id,s.kind,s.topic,s.starts_at,s.withdrawn_at,b.id as booking_id,g.nickname as partner,
        case when b.id is null then (select max(c.canceled_at) from peermock.bookings c where c.slot_id=s.id) end as canceled_at
      from peermock.slots s
      left join peermock.bookings b on b.slot_id=s.id and b.canceled_at is null
      left join peermock.members g on g.id=b.guest_id
      where s.host_id=$1
      union all
      select s.id,s.host_id,s.kind,s.topic,s.starts_at,s.withdrawn_at,b.id,h.nickname,b.canceled_at
      from peermock.bookings b join peermock.slots s on s.id=b.slot_id join peermock.members h on h.id=s.host_id
      where b.guest_id=$1
    )
    select * from entries where ${current}
    union all
    (select * from entries where not (${current}) order by starts_at desc limit 100)
    order by starts_at desc
  `, [actor, new Date(now)])).rows
}

export async function bookingDetail(actor: string, bookingId: string) {
  return (await db().query<Detail>(`
    select s.id,s.host_id,s.kind,s.topic,s.starts_at,s.meeting_url,b.id as booking_id,
      p.nickname as partner,p.company,p.title,p.approved_at,
      f.outcome,f.note,f.xmin::text as version,pf.outcome as partner_outcome,pf.note as partner_note
    from peermock.bookings b
    join peermock.slots s on s.id=b.slot_id
    join peermock.members a on a.id=$1 and a.approved_at is not null and not a.suspended
    join peermock.members p on p.id=case when s.host_id=$1 then b.guest_id else s.host_id end
    left join peermock.feedback f on f.booking_id=b.id and f.author_id=$1
    left join peermock.feedback pf on pf.booking_id=b.id and pf.author_id=p.id
    where b.id=$2 and (s.host_id=$1 or b.guest_id=$1) and b.canceled_at is null and s.withdrawn_at is null
  `, [actor, bookingId])).rows[0]
}

// Looks only at this booking. Anyone else who booked the same session, before or after, is not part of it.
// Only the host learns whether the session itself is closed.
export async function canceledBooking(actor: string, bookingId: string) {
  return (await db().query<{ hosting: boolean; closed: boolean | null }>(`
    select s.host_id=$1 as hosting, case when s.host_id=$1 then not (${notClosed}) end as closed
    from peermock.bookings b
    join peermock.slots s on s.id=b.slot_id
    join peermock.members a on a.id=$1 and a.approved_at is not null and not a.suspended
    where b.id=$2 and (s.host_id=$1 or b.guest_id=$1) and (b.canceled_at is not null or s.withdrawn_at is not null)
  `, [actor, bookingId])).rows[0]
}

// 'duplicate' means that nothing was written because this member already sent the same report.
// Feedback comes with the version its author started from, or '' if that is unknown. PostgreSQL gives a row a new xmin at every write.
// Saving it returns the version that is stored now.
// If the stored feedback has changed since, nothing is written and the stored feedback is returned.
export async function respond(
  actor: string, bookingId: string, response: {reason: string} | Feedback,
): Promise<'saved' | 'duplicate' | { saved: string } | { stored: Feedback }> {
  return transaction(async (client) => {
    await requireMember(actor, client)
    const { rows: [booking] } = await client.query<{ partner: string; ended: boolean }>(`
      select case when s.host_id=$1 then b.guest_id else s.host_id end as partner,
        s.starts_at+interval '1 hour'<=now() as ended
      from peermock.bookings b join peermock.slots s on s.id=b.slot_id
      where b.id=$2 and (s.host_id=$1 or b.guest_id=$1) and b.canceled_at is null and s.withdrawn_at is null
    `, [actor, bookingId])
    if (!booking) throw new InputError('This booking is no longer available.')
    if ('reason' in response) {
      const { rows: [written] } = await client.query(`
        insert into peermock.reports (booking_id,reporter_id,subject_id,reason) values ($1,$2,$3,$4)
        on conflict do nothing returning id
      `, [bookingId, actor, booking.partner, response.reason])
      if (written) return 'saved'
      const { rows: [same] } = await client.query(`
        select id from peermock.reports where booking_id=$1 and reporter_id=$2 and reason=$3
      `, [bookingId, actor, response.reason])
      if (same) return 'duplicate'
      throw new InputError('This report was not saved. We already have an earlier report from you for this session, so we can’t add another right now.')
    }
    if (!booking.ended) throw new InputError('You can leave feedback after the session ends.')
    // The lock that every transaction takes first keeps another save from coming between this check and the write.
    const { rows: [stored] } = await client.query<Feedback>(`
      select outcome,note,xmin::text as version from peermock.feedback where booking_id=$1 and author_id=$2
    `, [bookingId, actor])
    if (stored && stored.version !== response.version) {
      // The same content again replaces nothing, so it counts as saved.
      return stored.outcome === response.outcome && stored.note === response.note ? { saved: stored.version } : { stored }
    }
    const { rows: [written] } = await client.query<{ version: string }>(`
      insert into peermock.feedback (booking_id,author_id,outcome,note) values ($1,$2,$3,$4)
      on conflict (booking_id,author_id) do update set outcome=excluded.outcome,note=excluded.note
      returning xmin::text as version
    `, [bookingId, actor, response.outcome, response.note])
    return { saved: written.version }
  })
}

// Stops unless the member is still as the admin's page showed them. PostgreSQL gives their row a new xmin at every write.
// The lock that every transaction takes first keeps another decision from coming between this check and the write.
async function requireShown(client: PoolClient, subject: string, version: string, suspended: boolean) {
  const { rows: [target] } = isId(subject) ? await client.query<Member & { version: string }>(`
    select *,xmin::text as version from peermock.members where id=$1
  `, [subject]) : { rows: [] }
  if (!target || target.version !== version || target.suspended !== suspended) throw new InputError(outdatedAdmin)
  return target
}

export async function suspend(actor: string, subject: string, report: string, version: string) {
  await transaction(async (client) => {
    await requireMember(actor, client, true)
    const target = await requireShown(client, subject, version, false)
    const open = isId(report) && (await client.query(`
      select 1 from peermock.reports where id=$1 and subject_id=$2 and resolved_at is null
    `, [report, subject])).rowCount
    if (!open) throw new InputError(outdatedAdmin)
    if (target.admin) throw new InputError('This account cannot be suspended.')
    await client.query('update peermock.members set suspended=true where id=$1', [subject])
    const { rows } = await client.query<{id: string; host_id: string; guest_id: string}>(`
      select b.id,s.host_id,b.guest_id from peermock.bookings b join peermock.slots s on s.id=b.slot_id
      where s.starts_at>clock_timestamp() and b.canceled_at is null and (s.host_id=$1 or b.guest_id=$1)
    `, [subject])
    for (const booking of rows) await cancelBooking(client, booking.id, booking.host_id, booking.guest_id)
    await client.query(`
      update peermock.slots set withdrawn_at=now() where host_id=$1 and starts_at>now() and withdrawn_at is null
    `, [subject])
  })
}

// Changes only the member's access: what suspending canceled stays canceled, and nobody is emailed.
// Like suspending, it is not for admin accounts. The page never lists them.
export async function restore(actor: string, subject: string, version: string) {
  await transaction(async (client) => {
    await requireMember(actor, client, true)
    const target = await requireShown(client, subject, version, true)
    if (target.admin) throw new InputError('Record not found.')
    await client.query('update peermock.members set suspended=false where id=$1', [subject])
  })
}

export const reportsPerPage = 25
export const suspendedPerPage = 25

// A page past the end shows the last one, so resolving its only report or restoring its only member never leaves an empty page.
export async function adminData(actor: string, reportsPage = 1, suspendedPage = 1) {
  await requireMember(actor, undefined, true)
  const [applications, reports, suspended, slots, metrics] = await Promise.all([
    db().query<Application>(`
      select a.*,m.nickname from peermock.applications a join peermock.members m on m.id=a.member_id
      where a.status='pending' and not m.suspended order by a.submitted_at limit 100
    `),
    db().query<{id: string; subject_id: string; reporter: string; subject: string; subject_suspended: boolean; subject_version: string; reason: string; created_at: Date; total: number; page: number}>(`
      select r.id,r.subject_id,a.nickname as reporter,p.nickname as subject,p.suspended as subject_suspended,p.xmin::text as subject_version,r.reason,r.created_at,r.total,r.page from (
        select *,(count(*) over ())::int as total,
          ((row_number() over (order by created_at,id)-1)/$2+1)::int as page
        from peermock.reports where resolved_at is null
      ) r
      join peermock.members a on a.id=r.reporter_id join peermock.members p on p.id=r.subject_id
      where r.page=least($1::int,(r.total-1)/$2+1) order by r.created_at,r.id
    `, [reportsPage, reportsPerPage]),
    db().query<Pick<Member, 'id' | 'nickname' | 'company' | 'title'> & { version: string; total: number; page: number }>(`
      select * from (
        select id,nickname,company,title,xmin::text as version,(count(*) over ())::int as total,
          ((row_number() over (order by lower(nickname),id)-1)/$2+1)::int as page
        from peermock.members where suspended and not admin
      ) m
      where page=least($1::int,(total-1)/$2+1) order by lower(nickname),id
    `, [suspendedPage, suspendedPerPage]),
    db().query<Slot>(`
      select s.id,s.starts_at,s.kind,m.nickname from peermock.slots s join peermock.members m on m.id=s.host_id
      where ${notClosed} and s.starts_at>clock_timestamp() order by s.starts_at limit 100
    `),
    db().query<Record<string, number>>(`
      select
        (select count(*) from peermock.applications where status='pending')::int as pending,
        (select count(*) from peermock.applications where status='approved')::int as approved,
        (select count(*) from peermock.applications where status='changes')::int as returned,
        (select coalesce(round(avg(extract(epoch from reviewed_at-submitted_at)/3600),1),0)
          from peermock.applications where reviewed_at is not null)::float as review_hours,
        (select count(*) from peermock.slots)::int as published,
        (select count(distinct slot_id) from peermock.bookings)::int as claimed,
        (select count(*) from peermock.bookings b join peermock.slots s on s.id=b.slot_id
          where b.canceled_at is null and s.starts_at<=now())::int as started,
        (select count(*) from peermock.bookings b where b.canceled_at is null
          and (select count(*) from peermock.feedback f where f.booking_id=b.id and f.outcome='completed')=2)::int as completed,
        (select count(*) from peermock.bookings where canceled_at is not null)::int as canceled,
        (select count(distinct booking_id) from peermock.feedback where outcome='no_show')::int as no_show,
        (select count(*) from peermock.bookings b join peermock.slots s on s.id=b.slot_id
          where b.canceled_at is null and s.starts_at+interval '1 hour'<=now()
          and (select count(*) from peermock.feedback f where f.booking_id=b.id)<2)::int as missing,
        (select count(*) from peermock.notifications where failed_at is not null)::int as mail_failed
    `),
  ])
  const paging = ([first]: { total: number; page: number }[], size: number) => {
    const { total, page } = first ?? { total: 0, page: 1 }
    return { total, page, pages: Math.max(1, Math.ceil(total / size)) }
  }
  return {
    applications: applications.rows, reports: reports.rows, suspended: suspended.rows, slots: slots.rows, metrics: metrics.rows[0],
    openReports: paging(reports.rows, reportsPerPage), suspendedMembers: paging(suspended.rows, suspendedPerPage),
  }
}
