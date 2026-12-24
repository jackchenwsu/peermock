import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'
import { requireUser } from '@/lib/auth'
import { isId } from '@/lib/domain'
import { bookingDetail } from '@/lib/store'
import { reportBooking } from '../../actions'
import { FeedbackForm } from '../../feedback-form'
import { LocalTime } from '../../local-time'
import { PageNotice } from '../../page-notice'
import { Frame } from '../../ui'

export default async function MockPage({ params }: {params: Promise<{id: string}>}) {
  const [actor, { id }] = await Promise.all([requireUser(), params])
  if (!isId(id)) notFound()
  const booking = await bookingDetail(actor.id, id)
  if (!booking) notFound()

  const ended = booking.starts_at.getTime() + 3600000 <= Date.now()
  // A date that hydrates differently (#41) must not make React rebuild the page, which would drop a rejected draft.
  return <Frame signedIn member><section className="narrow">
    <div className="subnav"><Link href="/community?tab=mine">Back to my sessions</Link></div>
    <h1>{booking.kind}</h1>
    <PageNotice />
    <div className="panel stack">
      <h2><Suspense><LocalTime iso={booking.starts_at.toISOString()} /></Suspense></h2>
      <p>Partner · <strong>{booking.partner}</strong></p>
      <p>{booking.company} · {booking.title}</p>
      <p className="trust">Professional profile verified · <Suspense><LocalTime iso={booking.approved_at.toISOString()} /></Suspense></p>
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
      <FeedbackForm id={id} outcome={booking.outcome ?? ''} note={booking.note ?? ''} />
    </div>}
    <details className="panel section-gap"><summary>Report an issue</summary>
      <form className="stack section-gap" action={reportBooking}>
        <input type="hidden" name="id" value={id} />
        <label>Reason for report (visible to admins only)<textarea name="reason" minLength={4} maxLength={600} required /></label>
        <button className="secondary">Submit report</button>
      </form>
    </details>
  </section></Frame>
}
