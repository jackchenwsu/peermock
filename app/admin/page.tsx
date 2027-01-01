import Link from 'next/link'
import { notFound } from 'next/navigation'
import { cookies } from 'next/headers'
import { requireUser } from '@/lib/auth'
import { adminPath, ownField, pageNumber } from '@/lib/domain'
import { pageNotice } from '@/lib/page-messages'
import { adminData, member } from '@/lib/store'
import { cancelSlot, moderate, restoreAccess, reviewApplication, rotateInvite, suspendAccount } from '../actions'
import { CancelDialog } from '../cancel-dialog'
import { ConfirmDialog } from '../confirm-dialog'
import { PagedHeading } from './paged-heading'
import { RestoreButton } from './restore-button'
import { LocalTime } from '../local-time'
import { Frame, Notice, type Search } from '../ui'

export default async function Admin({ searchParams }: {searchParams: Search}) {
  const actor = await requireUser()
  const current = await member(actor.id)
  if (!current?.admin || !current.approved_at || current.suspended) notFound()
  const [query, jar] = await Promise.all([searchParams, cookies()])
  const { applications, reports, openReports, suspended, suspendedMembers, slots, metrics } = await adminData(actor.id, pageNumber(query.reports), pageNumber(query.suspended))
  const { total, page, pages } = openReports
  const shownPages = <>
    <input type="hidden" name="page" value={page} /><input type="hidden" name="suspended" value={suspendedMembers.page} />
  </>
  const prefix = `${actor.id}:`
  const invite = jar.get('pm_new_invite')?.value
  const rate = (number: number, total: number) => total ? `${Math.round(number / total * 100)}%` : 'N/A'
  return <Frame signedIn={actor.id} member admin>
    <h1>Community admin</h1><Notice {...pageNotice(query)} />
    <section className="panel section-gap">
      <h2>Community invite code</h2><p>Rotating the code invalidates the previous one. New applicants will need the latest code.</p>
      {invite?.startsWith(prefix) && <p className="notice">Copy and share this code with your community: <strong>{invite.slice(prefix.length)}</strong></p>}
      <form action={rotateInvite}><button className="secondary">Generate and rotate invite code</button></form>
    </section>
    <section className="section-gap">
      <h2>Pilot metrics</h2>
      <div className="metrics">
        <div><strong>{metrics.pending}</strong>Pending applications</div>
        <div><strong>{rate(metrics.approved, metrics.approved + metrics.returned)}</strong>Approval rate</div>
        <div><strong>{metrics.review_hours} hours</strong>Average review time</div>
        <div><strong>{rate(metrics.claimed, metrics.published)}</strong>Session booking rate</div>
        <div><strong>{metrics.started}</strong>Sessions started</div>
        <div><strong>{rate(metrics.completed, metrics.started)}</strong>Completion rate</div>
        <div><strong>{metrics.canceled}</strong>Canceled bookings</div>
        <div><strong>{metrics.no_show}</strong>No-show reports</div>
        <div><strong>{metrics.missing}</strong>Missing feedback</div>
        <div><strong>{metrics.mail_failed}</strong>Failed emails</div>
      </div>
    </section>
    <section className="section-gap">
      <h2>Applications to review</h2>
      {!applications.length && <p>No applications to review.</p>}
      <div className="cards">{applications.map((item) => <article key={item.id} className="panel card">
        <h3>{item.nickname}</h3><p>{item.company} · {item.title}</p>
        <p>Submitted <LocalTime iso={item.submitted_at.toISOString()} /></p>
        <a href={item.linkedin} target="_blank" rel="noreferrer">Review LinkedIn work history ↗</a>
        <form className="stack" action={reviewApplication}>
          <input type="hidden" name="id" value={item.id} />
          <label>Notes (required when requesting changes)<textarea name={ownField('reason', actor.id)} maxLength={600} /></label>
          <div className="actions"><button name="decision" value="approve">Approve</button><button className="secondary" name="decision" value="changes">Request changes</button></div>
        </form>
      </article>)}</div>
    </section>
    <section className="section-gap">
      <PagedHeading id="reports" page={page}>Open reports</PagedHeading>
      <p>{total ? `${total} open ${total === 1 ? 'report' : 'reports'}, oldest first.` : 'No open reports.'}</p>
      <div className="cards">{reports.map((item) => <article key={item.id} className="panel card">
        <h3>{item.reporter} reported {item.subject}</h3>
        <p>Submitted <LocalTime iso={item.created_at.toISOString()} /></p>
        <p className="preserve">{item.reason}</p>
        {item.subject_suspended && <p>{item.subject}’s account is suspended.</p>}
        <div className="actions">
          <form action={moderate}>
            <input type="hidden" name="id" value={item.id} />{shownPages}
            <button name="decision" value="resolve" className="secondary">Mark as resolved</button>
          </form>
          {!item.subject_suspended && <ConfirmDialog danger action={suspendAccount} trigger="Suspend reported account"
            title="Suspend this account?" keep="Keep account active" confirm="Suspend account" progress="Suspending account…"
            body={<>{item.subject} won’t be able to use member pages. Their upcoming sessions and bookings will be canceled, and we’ll email both partners about each canceled booking. You can restore their access later, but what was canceled stays canceled.</>}>
            <input type="hidden" name="subject" value={item.subject_id} /><input type="hidden" name="report" value={item.id} />
            <input type="hidden" name="version" value={item.subject_version} />{shownPages}
          </ConfirmDialog>}
        </div>
      </article>)}</div>
      {pages > 1 && <nav className="actions section-gap" aria-label="Open reports pages">
        {page > 1 && <Link className="button secondary" href={`${adminPath(page - 1, suspendedMembers.page)}#reports`}>Previous reports</Link>}
        <span>Page {page} of {pages}</span>
        {page < pages && <Link className="button secondary" href={`${adminPath(page + 1, suspendedMembers.page)}#reports`}>Next reports</Link>}
      </nav>}
    </section>
    <section className="section-gap">
      <PagedHeading id="suspended" page={suspendedMembers.page}>Suspended members</PagedHeading>
      {suspendedMembers.total ? <>
        <p>{suspendedMembers.total} suspended {suspendedMembers.total === 1 ? 'member' : 'members'}, by community name.</p>
        <p>Restoring access doesn’t bring back sessions or bookings that were canceled. PeerMock doesn’t email the member.</p>
      </> : <p>No suspended members.</p>}
      <div className="cards">{suspended.map((item) => <article key={item.id} className="panel card">
        <h3>{item.nickname}</h3>
        {item.company && <p>{item.company} · {item.title}</p>}
        <form action={restoreAccess}>
          <input type="hidden" name="id" value={item.id} /><input type="hidden" name="version" value={item.version} />{shownPages}
          <RestoreButton nickname={item.nickname} />
        </form>
      </article>)}</div>
      {suspendedMembers.pages > 1 && <nav className="actions section-gap" aria-label="Suspended members pages">
        {suspendedMembers.page > 1 && <Link className="button secondary" href={`${adminPath(page, suspendedMembers.page - 1)}#suspended`}>Previous members</Link>}
        <span>Page {suspendedMembers.page} of {suspendedMembers.pages}</span>
        {suspendedMembers.page < suspendedMembers.pages && <Link className="button secondary" href={`${adminPath(page, suspendedMembers.page + 1)}#suspended`}>Next members</Link>}
      </nav>}
    </section>
    <section className="section-gap">
      <h2>Upcoming sessions</h2>
      {!slots.length && <p>No upcoming sessions.</p>}
      <div className="cards">{slots.map((slot) => <article key={slot.id} className="panel card">
        <h3>{slot.kind} · {slot.nickname}</h3><p><LocalTime iso={slot.starts_at.toISOString()} /></p>
        <div className="actions">
          <CancelDialog admin action={cancelSlot} id={slot.id} host={slot.nickname} kind={slot.kind} iso={slot.starts_at.toISOString()} />
        </div>
      </article>)}</div>
    </section>
  </Frame>
}
