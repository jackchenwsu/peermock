import type { Metadata } from 'next'
import Link from 'next/link'
import { Contact, LastUpdated } from '../legal'
import { Frame } from '../ui'

export const metadata: Metadata = {
  title: 'Terms of service · PeerMock',
  description: 'How PeerMock works and the rules for using it.',
}

export default function Terms() {
  return <Frame><article className="narrow legal">
    <h1>Terms of service</h1>
    <LastUpdated />
    <p>This page explains how PeerMock works and the rules for using it. The <Link href="/privacy">privacy policy</Link> explains what happens to your information.</p>

    <h2>What PeerMock is</h2>
    <p>PeerMock is a community where software engineering candidates practice interviews with each other. Members publish and book 60-minute sessions for Coding, System Design or Behavioral interviews, take turns interviewing, and can then leave feedback.</p>
    <p>PeerMock has no video calls of its own. The host of a session adds a link to a meeting on another service.</p>

    <h2>Joining</h2>
    <ul>
      <li>You need the current community invite code and an email address that you can open.</li>
      <li>You submit a community name, your LinkedIn profile, company and job title. An admin reviews your LinkedIn work history, then approves your profile or asks you to change it.</li>
      <li>You can publish and book sessions once an admin has approved you.</li>
      <li>A LinkedIn profile can belong to only one member.</li>
    </ul>

    <h2>Your profile</h2>
    <ul>
      <li>Enter your current or most recent role as shown on LinkedIn.</li>
      <li>If you change your LinkedIn link, company or job title, an admin reviews the change. Your approved details stay in use until then. You can’t send another change while one is under review.</li>
      <li>“Profile verified” means that an admin approved the member’s LinkedIn profile, company and job title. PeerMock runs no automatic identity check.</li>
    </ul>

    <h2>Sessions</h2>
    <ul>
      <li>To publish a session, you choose an interview type and a future start time, and add a meeting link that starts with https. A practice topic is optional.</li>
      <li>You can’t book your own session, or have two sessions that overlap.</li>
      <li>You can’t edit a session after you publish it. You can remove it and publish a new one.</li>
      <li>Take turns interviewing, and leave time for feedback.</li>
    </ul>

    <h2>Canceling</h2>
    <ul>
      <li>You can cancel until the session’s start time.</li>
      <li>If you booked the session and cancel, the session closes. The host can publish a new one.</li>
      <li>If you host the session and remove it, any booking for it is canceled too.</li>
      <li>When a booking is canceled, PeerMock tries to email both partners.</li>
      <li>Admins can also remove a session before it starts.</li>
    </ul>

    <h2>Feedback</h2>
    <p>After the session ends, you can say whether it was completed or your partner didn’t show, and write a private note. Your partner can read the note. PeerMock suggests naming one thing that went well, giving a specific example, and suggesting one next step.</p>

    <h2>Reports and suspension</h2>
    <ul>
      <li>If something goes wrong, open the session page and choose “Report an issue”. You can do this before or after the session, but not once the booking is canceled.</li>
      <li>Admins read the report. They can mark it as resolved or suspend the account of the person it is about.</li>
      <li>When an account is suspended, its upcoming sessions and bookings are canceled, and PeerMock tries to email both partners about each canceled booking. The suspended member can’t publish, book or open session pages.</li>
      <li>An admin can restore access to a suspended account. Sessions and bookings that were canceled stay canceled, and PeerMock doesn’t email the member.</li>
      <li>PeerMock gives suspended members no way to contact an admin. If your account is suspended and you have a question, you can only send it through GitHub, as described under Contact.</li>
    </ul>

    <Contact about="questions about these terms" />
  </article></Frame>
}
