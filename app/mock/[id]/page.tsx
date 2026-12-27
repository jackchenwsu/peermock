import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'
import { requireUser } from '@/lib/auth'
import { isId } from '@/lib/domain'
import { bookingDetail, canceledBooking } from '@/lib/store'
import { FeedbackForm } from '../../feedback-form'
import { LocalTime } from '../../local-time'
import { PageNotice } from '../../page-notice'
import { ReportForm } from '../../report-form'
import { Frame } from '../../ui'

export default async function MockPage({ params }: {params: Promise<{id: string}>}) {
  const { id } = await params
  const actor = await requireUser(id)
  if (!isId(id)) notFound()
  const booking = await bookingDetail(actor.id, id)
  if (!booking) {
    const canceled = await canceledBooking(actor.id, id)
    if (!canceled) notFound()
    return <Frame signedIn member><section className="narrow">
      <h1>Session canceled</h1>
      <p>{!canceled.hosting ? 'This session was canceled, so this link no longer works.'
        : canceled.closed ? 'The booking was canceled, so this session is closed. You can publish a new session with a new meeting link.'
        : 'This booking was canceled, so this link no longer works. The session has a newer booking under My sessions.'}</p>
      <Link className="button" href="/community">Back to the community page</Link>
    </section></Frame>
  }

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
      <FeedbackForm member={actor.id} id={id} outcome={booking.outcome ?? ''} note={booking.note ?? ''} />
    </div>}
    <ReportForm member={actor.id} id={id} />
  </section></Frame>
}
