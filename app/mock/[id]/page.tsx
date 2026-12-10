import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireUser } from '@/lib/auth'
import { isId } from '@/lib/domain'
import { bookingDetail } from '@/lib/store'
import { respondToBooking } from '../../actions'
import { LocalTime } from '../../local-time'
import { Frame, Notice, one, type Search } from '../../ui'

export default async function MockPage({ params, searchParams }: {params: Promise<{id: string}>; searchParams: Search}) {
  const [actor, { id }, query] = await Promise.all([requireUser(), params, searchParams])
  if (!isId(id)) notFound()
  const booking = await bookingDetail(actor.id, id)
  if (!booking) notFound()

  const ended = booking.starts_at.getTime() + 3600000 <= Date.now()
  return <Frame signedIn member><section className="narrow">
    <div className="subnav"><Link href="/community?tab=mine">Back to my sessions</Link></div>
    <h1>{booking.kind}</h1>
    <Notice error={one(query.error)} done={one(query.done)} />
    <div className="panel stack">
      <h2><LocalTime iso={booking.starts_at.toISOString()} /></h2>
      <p>Partner · <strong>{booking.partner}</strong></p>
      <p>{booking.company} · {booking.title}</p>
      <p className="trust">Professional profile verified · <LocalTime iso={booking.approved_at.toISOString()} /></p>
      {booking.topic && <p>Practice topic · {booking.topic}</p>}
      <div className="actions">
        <a className="button" href={booking.meeting_url} target="_blank" rel="noreferrer">Open meeting</a>
        <a className="button secondary" href={`/mock/${id}/calendar`}>Download calendar invite</a>
      </div>
    </div>
    {ended && <div className="panel stack section-gap">
      <h2>Interview feedback</h2>
      {booking.outcome === 'completed' && booking.partner_outcome === 'completed' && <p className="trust">Both partners marked this session complete</p>}
      {booking.partner_note && <div className="notice"><strong>Feedback from your partner</strong><p className="preserve">{booking.partner_note}</p></div>}
      <form className="stack" action={respondToBooking}>
        <input type="hidden" name="id" value={id} />
        <label>Session outcome<select name="outcome" defaultValue={booking.outcome ?? ''} required>
          <option value="" disabled>Select an outcome</option><option value="completed">Completed</option><option value="no_show">Partner didn’t show</option>
        </select></label>
        <label>Private feedback for your partner (optional)<textarea name="note" maxLength={1200} defaultValue={booking.note ?? ''} /></label>
        <button className="secondary">Save feedback</button>
      </form>
    </div>}
    <details className="panel section-gap"><summary>Report an issue</summary>
      <form className="stack section-gap" action={respondToBooking}>
        <input type="hidden" name="id" value={id} /><input type="hidden" name="response" value="report" />
        <label>Reason for report (visible to admins only)<textarea name="reason" minLength={4} maxLength={600} required /></label>
        <button className="secondary">Submit report</button>
      </form>
    </details>
  </section></Frame>
}
