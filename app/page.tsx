import Link from 'next/link'
import { Frame } from './ui'
import { kinds } from '@/lib/domain'

export default function Home() {
  return <Frame>
    <section className="hero">
      <div>
        <h1>Find a partner.<br/>Practice with confidence.</h1>
        <p>A peer mock interview community for software engineering candidates. Book a session, take turns interviewing, and exchange feedback.</p>
        <div className="actions"><Link className="button" href="/login?mode=join">Join the community</Link><Link className="button secondary" href="/login">Member sign in</Link></div>
      </div>
      <div className="hero-panel">
        <p className="hero-label">What would you like to practice?</p>
        {kinds.map((kind) => <div className="hero-row" key={kind}>{kind}<span aria-hidden="true">↗</span></div>)}
        <p className="hero-note">60 minutes · Community booking · Practice both sides</p>
      </div>
    </section>
    <section className="steps" aria-label="How to join and book a session">
      <article><h2>Share your professional profile</h2><p>Apply with a community invite code. An admin will review your LinkedIn work history.</p></article>
      <article><h2>Find a time</h2><p>Book an open slot or publish your availability for a partner.</p></article>
      <article><h2>Exchange feedback</h2><p>Take turns interviewing, then leave private feedback for your partner.</p></article>
    </section>
  </Frame>
}
