import { createHash, timingSafeEqual } from 'node:crypto'
import { db } from '@/lib/db'
import { notClosed } from '@/lib/store'

export const runtime = 'nodejs'
export const maxDuration = 55

type Notification = {
  id: string
  member_id: string
  ref_id: string
  kind: 'approved' | 'changes' | 'confirmed' | 'canceled' | 'reminder'
  attempts: number
  first_attempt_at: Date
}

const subjects = {
  approved: 'PeerMock profile approved',
  changes: 'PeerMock profile update requested',
  confirmed: 'PeerMock session confirmed',
  canceled: 'PeerMock session canceled',
  reminder: 'Your PeerMock session is coming up',
}

function authorized(request: Request, secret: string) {
  const digest = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(digest(request.headers.get('authorization') ?? ''), digest(`Bearer ${secret}`))
}

async function recipient(job: Notification) {
  const result = await db().query<{ email: string; eligible: boolean; host_closed: boolean | null }>(`
    select peermock.notification_email(n.id) as email,
      n.kind='canceled' and s.host_id=n.member_id and not m.suspended and not (${notClosed}) as host_closed, case
      when n.kind in ('approved','changes') then not m.suspended and a.status=n.kind
        and not exists (
          select 1 from peermock.applications newer
          where newer.member_id=m.id and newer.submitted_at>a.submitted_at
        )
      when n.kind='canceled' then b.canceled_at is not null
      else not m.suspended and b.id is not null and b.canceled_at is null
        and s.withdrawn_at is null and s.starts_at>now()
      end as eligible
    from peermock.notifications n
    join peermock.members m on m.id=n.member_id
    left join peermock.applications a on a.id=n.ref_id and n.kind in ('approved','changes')
    left join peermock.bookings b on b.id=n.ref_id and n.kind in ('confirmed','canceled','reminder')
    left join peermock.slots s on s.id=b.slot_id
    where n.id=$1
  `, [job.id])
  const row = result.rows[0]
  return row?.eligible ? row : undefined
}

export async function GET(request: Request) {
  const { CRON_SECRET: secret, RESEND_API_KEY: apiKey, MAIL_FROM: from, APP_URL: appUrl } = process.env
  if (!secret || !authorized(request, secret)) return new Response(null, { status: 401 })
  if (!apiKey || !from || !appUrl) return new Response('Mail configuration required', { status: 503 })

  const result = await db().query<Notification>(`
    with ready as (
      select id from peermock.notifications
      where done_at is null and failed_at is null and due_at<=now()
      order by due_at limit 24 for update skip locked
    )
    update peermock.notifications n
    set due_at=now()+interval '5 minutes', attempts=attempts+1, first_attempt_at=coalesce(first_attempt_at,now())
    from ready where n.id=ready.id returning n.id,n.member_id,n.ref_id,n.kind,n.attempts,n.first_attempt_at
  `)

  let failed = 0
  for (let i = 0; i < result.rows.length; i += 6) {
    await Promise.all(result.rows.slice(i, i + 6).map(async (job) => {
      const target = await recipient(job)
      if (!target) {
        await db().query('update peermock.notifications set done_at=now() where id=$1', [job.id])
        return
      }
      let terminal = job.attempts > 8 || Date.now() - job.first_attempt_at.getTime() > 23 * 3600000
      if (!terminal) {
        const path = job.kind === 'approved' || job.kind === 'changes' ? '/community?tab=profile' :
          job.kind === 'canceled' ? '/community?tab=mine' : `/mock/${job.ref_id}`
        // Only an active host can publish again.
        const next = target.host_closed ? ' The booking was canceled, so this session is closed. You can publish a new session with a new meeting link.' : ''
        try {
          const response = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': job.id },
            body: JSON.stringify({ from, to: target.email, subject: subjects[job.kind],
              text: `${subjects[job.kind]}.${next} Sign in to view details:\n${new URL(path, appUrl).href}` }),
            signal: AbortSignal.timeout(8000),
          })
          if (response.ok) {
            await db().query('update peermock.notifications set done_at=now() where id=$1', [job.id])
            return
          }
          terminal = [400, 401, 403, 404, 422].includes(response.status)
          console.error('PeerMock email rejected', job.id, response.status)
        } catch {
          console.error('PeerMock email attempt failed', job.id)
        }
      }
      failed++
      if (terminal) await db().query('update peermock.notifications set failed_at=now() where id=$1', [job.id])
    }))
  }
  return Response.json({ processed: result.rowCount, failed })
}
