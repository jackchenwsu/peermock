import Link from 'next/link'
import { cookies } from 'next/headers'
import { requireUser, signInMark } from '@/lib/auth'
import { inviteFor, kinds, ownField } from '@/lib/domain'
import { pageNotice } from '@/lib/page-messages'
import { latestApplication, member, myBookings, openSlots, type Application, type Booking, type Member } from '@/lib/store'
import { bookSlot, cancelSlot, submitProfile } from '../actions'
import { CancelDialog } from '../cancel-dialog'
import { LocalTime, PublishForm } from '../local-time'
import { PrivateReport } from '../private-report'
import { Frame, Notice, one, type Search } from '../ui'

function Profile({ id, current, latest, email, needsInvite }: {id: string; current?: Member; latest?: Application; email?: string; needsInvite: boolean}) {
  if (current?.suspended) return <section className="narrow"><h1>Account suspended</h1><p><PrivateReport about="questions" /></p></section>
  const pending = latest?.status === 'pending'
  return <section className="narrow">
    <h1>{current?.approved_at ? 'Member profile' : 'Professional profile review'}</h1>
    {pending && <div className="notice" role="status">Your profile is under review. We’ll email you when an admin has reviewed it.</div>}
    {latest?.status === 'changes' && <div className="notice" role="status">Please update your profile. {latest.reason}</div>}
    {current?.approved_at && <p className="trust">Professional profile verified · <LocalTime iso={current.approved_at.toISOString()} /></p>}
    {!current && email && <p>You’re signed in as <strong>{email}</strong>. If you already have a PeerMock profile, sign out and use the email address you joined with.</p>}
    {pending ? <dl className="panel summary">
      <dt>Community name</dt><dd>{current?.nickname}</dd><dt>Company and title</dt><dd>{latest.company} · {latest.title}</dd>
      <dt>LinkedIn profile</dt><dd><a href={latest.linkedin} target="_blank" rel="noreferrer">{latest.linkedin}</a></dd>
    </dl> : <form action={submitProfile} className="panel stack">
      {needsInvite && <label>Community invite code<input name={ownField('invite', id)} maxLength={100} required /></label>}
      <label>Community name<input name={ownField('nickname', id)} minLength={2} maxLength={30} defaultValue={current?.nickname} required /></label>
      <label>LinkedIn profile<span className="hint">Only you and the reviewing admins can see your profile link.</span>
        <input name={ownField('linkedin', id)} inputMode="url" placeholder="https://www.linkedin.com/in/your-name" maxLength={500} defaultValue={latest?.linkedin ?? current?.linkedin ?? ''} required />
      </label>
      <p className="hint">Enter your current or most recent role as shown on LinkedIn. After approval, confirmed partners can see your company and title.</p>
      <label>Company<input name={ownField('company', id)} maxLength={120} defaultValue={latest?.company ?? current?.company ?? ''} required /></label>
      <label>Job title<input name={ownField('title', id)} maxLength={120} defaultValue={latest?.title ?? current?.title ?? ''} required /></label>
      <fieldset aria-describedby="interests-hint">
        <legend>Practice interests (optional)</legend>
        <p id="interests-hint" className="hint">Selected types filter your initial session list. All shows every type.</p>
        <div className="options">{kinds.map((kind) => <label key={kind}><input type="checkbox" name={ownField('preferences', id)} value={kind} defaultChecked={current?.preferences.includes(kind)} />{kind}</label>)}</div>
      </fieldset>
      <button>{current?.approved_at ? 'Save profile' : 'Submit for review'}</button>
    </form>}
  </section>
}

export default async function Community({ searchParams }: {searchParams: Search}) {
  const actor = await requireUser()
  const [query, current] = await Promise.all([searchParams, member(actor.id)])
  const active = Boolean(current?.approved_at && !current.suspended)
  const tab = active ? one(query.tab) ?? 'find' : 'profile'
  const filter = kinds.find((kind) => kind === query.kind)
  const filters = filter ? [filter] : query.kind === 'all' ? [] : current?.preferences ?? []
  const notice = pageNotice(query)
  let content: React.ReactNode

  if (tab === 'profile') {
    const [latest, jar] = await Promise.all([latestApplication(actor.id), cookies()])
    content = <Profile id={actor.id} current={current} latest={latest} email={actor.email}
      needsInvite={!current && (!inviteFor(jar.get('pm_invite')?.value, actor.email) || Boolean(notice.error))} />
  } else if (tab === 'publish') {
    content = <section className="narrow">
      <h1>Publish a session</h1>
      <p className="hint">Each session is 60 minutes. Take turns interviewing and leave time for feedback.</p>
      <PublishForm member={actor.id} />
    </section>
  } else if (tab === 'mine') {
    // One reading of the clock, so every card is selected, grouped and rendered against the same moment.
    const now = Date.now()
    const bookings = await myBookings(actor.id, now)
    const hasEnded = (slot: Booking) => slot.starts_at.getTime() + 3600000 <= now
    const upcoming: Booking[] = []
    const past: Booking[] = []
    for (const slot of bookings) {
      const canceled = slot.withdrawn_at || slot.canceled_at
      ;(canceled || hasEnded(slot) ? past : upcoming).push(slot)
    }
    upcoming.sort((a, b) => a.starts_at.getTime() - b.starts_at.getTime())
    past.sort((a, b) => b.starts_at.getTime() - a.starts_at.getTime())
    const groups = [{ heading: 'Upcoming', slots: upcoming }, { heading: 'Past and canceled', slots: past }]
    content = <section>
      <div className="heading"><h1>My sessions</h1><Link className="button" href="/community?tab=publish">Publish a session</Link></div>
      {!bookings.length && <div className="empty">You haven’t published or booked a session yet. <Link href="/community">Browse open sessions</Link></div>}
      {groups.map(({ heading, slots }) => slots.length > 0 && <section className="section-gap" key={heading}>
        <h2>{heading}</h2>
        <div className="cards">{slots.map((slot) => {
          const canceled = slot.withdrawn_at || slot.canceled_at
          const future = slot.starts_at.getTime() > now
          const activeBooking = slot.booking_id && !canceled
          return <article className="panel card" key={slot.booking_id ?? slot.id}>
            <p className="kind">{slot.kind}</p><h3><LocalTime iso={slot.starts_at.toISOString()} /></h3>
            <p>{canceled ? 'Canceled' : activeBooking ? `Partner · ${slot.partner}` : future ? 'Waiting for a partner' : hasEnded(slot) ? 'Session ended' : 'In progress'}</p>
            {slot.topic && <p>{slot.topic}</p>}
            {slot.host_id === actor.id && slot.canceled_at && <p className="hint">The booking was canceled, so this session is closed. You can publish a new session with a new meeting link.</p>}
            <div className="actions">
              {activeBooking && <Link className="button secondary" href={`/mock/${slot.booking_id}`}>Session details</Link>}
              {future && !canceled && <CancelDialog action={cancelSlot} id={slot.id} booking={slot.booking_id}
                hosting={slot.host_id === actor.id} partner={slot.partner} kind={slot.kind} iso={slot.starts_at.toISOString()} />}
            </div>
          </article>
        })}</div>
      </section>)}
    </section>
  } else {
    const slots = await openSlots(actor.id, filters)
    content = <section>
      <div className="heading"><div><h1>Find a session</h1><p>Choose a time that works for both of you. Sessions are 60 minutes.</p></div><Link className="button" href="/community?tab=publish">Publish a session</Link></div>
      <nav className="filters" aria-label="Filter by interview type">
        <Link href="/community?kind=all" aria-current={filters.length === 0 ? 'page' : undefined}>All</Link>
        {kinds.map((kind) => <Link key={kind} href={`/community?kind=${encodeURIComponent(kind)}`} aria-current={filters.includes(kind) ? 'page' : undefined}>{kind}</Link>)}
      </nav>
      {!slots.length && <div className="empty">No open sessions match this filter yet. <div className="actions">
        <Link className="button" href="/community?tab=publish">Publish one</Link>
        {filters.length > 0 && <Link className="button secondary" href="/community?kind=all">Show all sessions</Link>}
      </div></div>}
      <div className="cards">{slots.map((slot) => <article className="panel card" key={slot.id}>
        <p className="kind">{slot.kind}</p><h2><LocalTime iso={slot.starts_at.toISOString()} /></h2>
        <p>{slot.nickname} <span className="trust">· Profile verified</span></p>
        {slot.topic && <p>{slot.topic}</p>}
        {actor.id === slot.host_id ? <Link href="/community?tab=mine">Manage my sessions</Link> : <form action={bookSlot}>
          <input type="hidden" name="id" value={slot.id} /><button className="secondary">Book this session</button>
        </form>}
      </article>)}</div>
    </section>
  }
  return <Frame session={await signInMark(actor.id)} signedIn member={active} admin={active && current?.admin}>
    {active && <div className="subnav"><Link href="/community?tab=profile">Member profile</Link></div>}
    <Notice {...notice} />{content}
  </Frame>
}
