import type { Metadata } from 'next'
import Link from 'next/link'
import { Contact, LastUpdated } from '../legal'
import { Frame } from '../ui'

export const metadata: Metadata = {
  title: 'Privacy policy · PeerMock',
  description: 'What PeerMock collects, who can see it, and what is kept.',
}

export default function Privacy() {
  return <Frame><article className="narrow legal">
    <h1>Privacy policy</h1>
    <LastUpdated />
    <p>PeerMock is a peer mock interview community for software engineering candidates. This page explains what PeerMock collects, who can see it, and what is kept. The rules for using the site are in the <Link href="/terms">terms of service</Link>.</p>

    <h2>What we collect</h2>
    <h3>When you ask to join or sign in</h3>
    <ul>
      <li><strong>Your email address.</strong> We use it to send you a sign-in code and to find your account.</li>
      <li><strong>An account record, even if you don’t finish joining.</strong> When you ask to join with a valid invite code, Supabase, our sign-in service, creates a record with your email address. It does this before you enter the emailed code. The record stays if you never enter that code, never submit a profile, or are never approved.</li>
      <li><strong>The invite code.</strong> The community shares one current code. Our database keeps only a SHA-256 hash of it, which is a fingerprint used to check the code you type. We don’t record on your profile which code you used. If the code you type is wrong, we don’t save it or your email address in our database.</li>
      <li><strong>Sign-in activity.</strong> Supabase records when you confirmed your email address, when you last signed in, and your active sign-ins.</li>
    </ul>
    <h3>When you submit a profile</h3>
    <ul>
      <li>Your community name, LinkedIn profile link, company and job title.</li>
      <li>The interview types you want to practice, if you choose any.</li>
      <li>Your application’s status, when you sent it, who reviewed it and when, and any note the admin wrote. You see the note if the admin asks for changes. A note written with an approval is saved but not shown to you.</li>
    </ul>
    <p>An admin opens your LinkedIn page to review your work history. PeerMock’s software doesn’t collect anything from LinkedIn.</p>
    <h3>When you use PeerMock as a member</h3>
    <ul>
      <li><strong>Sessions you publish:</strong> interview type, start time, practice topic and meeting link.</li>
      <li><strong>Bookings:</strong> who booked which session, when, and when a booking was canceled.</li>
      <li><strong>Feedback:</strong> the outcome you choose and the note you write.</li>
      <li><strong>Reports:</strong> what you write, the session it is about, who sent it, who it is about, and when.</li>
      <li><strong>Emails we send:</strong> the type of notice, who it was for, when it was due, and our attempts to send it.</li>
    </ul>
    <p>Your browser uses your time zone to show session times. We save the start time of a session, but not your time zone. If Google sign-in is available, the sign-in page also checks which browser you use, so it can warn you when Google may not open there. We don’t save that check.</p>

    <h2>Who can see it</h2>
    <h3>Other members, before a booking</h3>
    <p>Approved members can see your open sessions: your community name, the interview type, start time and topic, and that your profile is verified. People who are waiting for approval or suspended can’t.</p>
    <h3>Your session partner, after a booking</h3>
    <ul>
      <li>You both see each other’s community name, company, job title and the date the profile was verified, along with the topic and the meeting link.</li>
      <li>After the session ends, your partner can read the feedback note you write. If you both choose “Completed”, the page says so. Otherwise your partner isn’t shown the outcome you chose.</li>
      <li>The session page stays available after the session. A past partner who opens it sees your current approved company and job title, even if they changed since.</li>
      <li>You can each download a calendar file with the interview type, the time and a link to the session page. PeerMock can’t change or remove a file you have downloaded.</li>
      <li>Your partner isn’t shown your email address, LinkedIn link or practice interests.</li>
    </ul>
    <h3>Community admins</h3>
    <p>Admins see what other members see. The admin page also shows them:</p>
    <ul>
      <li>Applications waiting for review, with community name, LinkedIn link, company, job title and time sent.</li>
      <li>Open reports, with the report text, the time, and the community names of the person who sent it and the person it is about. Every admin can see every open report, including one about an admin.</li>
      <li>Suspended members, with their community name, company and job title. Open reports also say when the person they are about is suspended.</li>
      <li>Upcoming sessions, with the host’s community name, interview type and start time.</li>
      <li>Totals for the community, such as how many sessions were completed.</li>
    </ul>
    <p>The admin page doesn’t show email addresses, feedback notes, meeting links or topics. PeerMock doesn’t send a notice to the person you report.</p>
    <h3>People who run the site and its database</h3>
    <p>People with administrator access to PeerMock’s database can read everything stored in it. That includes email addresses, LinkedIn links, meeting links, feedback and reports.</p>
    <h3>The public</h3>
    <p>Profiles, sessions and feedback aren’t shown to people who are signed out. “Send feedback” at the bottom of our pages opens GitHub Discussions, where anything you post is public.</p>

    <h2>Services we use</h2>
    <h3>Supabase</h3>
    <p>Supabase provides our database and our sign-in service, so it holds the information listed under “What we collect”. It creates the sign-in codes that are emailed to you. It also <a href="https://supabase.com/docs/guides/auth/audit-logs">logs sign-in events</a>.</p>
    <h3>Vercel</h3>
    <p>Vercel hosts the site. The pages you open and the forms you send pass through it. <a href="https://vercel.com/legal/privacy-notice">Vercel’s privacy notice</a> says it collects visitors’ IP address, a location based on that address, and system configuration information.</p>
    <h3>Resend</h3>
    <p>Resend delivers our sign-in code emails, and our notices about profile reviews, confirmed bookings, cancellations and upcoming sessions. For a sign-in code, it receives your email address and the email with the code. For a notice, it receives your email address, a subject line, and a short text with a link to PeerMock. The notices don’t contain names, session times or meeting links. The people who manage PeerMock’s Resend account <a href="https://resend.com/docs/dashboard/emails/introduction">can view the emails it has sent</a>, including the codes.</p>
    <h3>Google</h3>
    <p>Google sign-in is optional and may be turned off. When it is off, the sign-in page has no Google button. When it is on, you can still use an email code, and PeerMock sends you to Google only if you choose “Continue with Google”.</p>
    <p>If you do:</p>
    <ul>
      <li>Google shares <a href="https://support.google.com/accounts/answer/12921417">your name, email address and profile picture</a> with our sign-in service, Supabase. We use your email address to find or create your account. We don’t ask Google for anything beyond this basic information.</li>
      <li>Supabase keeps your Google account ID, name, email address and the web address of your picture in its sign-in records. It keeps them even if you have no invite code and never join.</li>
      <li>Supabase also holds the access token Google issues while the sign-in is being completed. If the sign-in isn’t finished, Supabase may keep the token longer.</li>
      <li>PeerMock’s own tables and cookies don’t keep your Google name, picture, account ID or access token, and the site doesn’t show them to anyone.</li>
    </ul>
    <p>Removing PeerMock’s access in your Google Account doesn’t take back information that was already shared.</p>
    <h3>Meeting links</h3>
    <p>PeerMock has no video calls of its own. A meeting link opens the service your host chose, which has its own privacy policy.</p>

    <h2>Cookies</h2>
    <p>PeerMock sets cookies when you sign in or join. It doesn’t save anything in your browser’s other storage.</p>
    <ul>
      <li><strong>pm_email</strong> remembers the address your code was sent to. It lasts 10 minutes from your latest code. We remove it when you sign in or sign out.</li>
      <li><strong>pm_invite</strong> remembers, while you join, your email address and the hash of the invite code. It lasts 30 minutes. We remove it when you submit your profile or sign out.</li>
      <li><strong>sb-…-auth-token</strong> keeps you signed in. It holds sign-in tokens, your user ID and your email address, and may be split into several cookies. It lasts up to 400 days and is renewed while you use the site. We remove it when you sign out.</li>
      <li><strong>sb-…-code-verifier</strong> is one or more cookies holding random values that our sign-in software creates when you ask for an email code. They last up to 400 days, including after you sign in. We remove them when you sign out.</li>
      <li><strong>pm_google</strong> is set only if you choose Google sign-in. It holds a random value for finishing the sign-in, whether you are joining, and the session page you came from, if any. It lasts 10 minutes, or 1 hour if you came from a session page. We remove it when you return from Google or sign out.</li>
      <li><strong>pm_new_invite</strong> is for admins only. It shows a newly created invite code for 5 minutes. We remove it at sign-out.</li>
    </ul>
    <p>If you come back to PeerMock after a failed or canceled Google sign-in, we remove pm_google. If you don’t come back, it stays until its time runs out or you sign out. If a sign-in fails or you give up partway, other cookies already set stay until their times run out or you sign out. This includes the sb-…-code-verifier cookies. You can also clear any of them in your browser. Google’s own pages may <a href="https://policies.google.com/technologies/cookies">set Google’s cookies</a>.</p>

    <h2>What is kept and what is deleted</h2>
    <p>PeerMock’s software doesn’t delete profiles, applications, sessions, bookings, feedback, reports or email records from the database. There is no button to delete your account. These actions change what is shown or stored:</p>
    <ul>
      <li><strong>Changing your profile.</strong> A new community name or new practice interests replace the old ones. A new LinkedIn link, company or job title goes to an admin for review, and earlier applications are kept. Your approved details stay in use until the new ones are approved.</li>
      <li><strong>Changing your feedback.</strong> The new outcome and note replace the old ones.</li>
      <li><strong>Canceling a booking.</strong> The booking is marked as canceled and kept, and its session page closes for both of you. The session also closes, so nobody can book it again. It is kept, including the meeting link. The host can publish a new session with a new meeting link. You both still see the canceled session’s type, time and topic under My sessions.</li>
      <li><strong>Removing a session.</strong> The session, and any booking for it, is marked as canceled and kept, including the meeting link. Its session page closes. The host, and a partner whose booking was canceled this way, still see its type, time and topic under My sessions.</li>
      <li><strong>Resolving a report.</strong> The report leaves the admin page but is kept.</li>
      <li><strong>Suspension.</strong> The member’s upcoming sessions and bookings are canceled, and they can no longer use member pages. Any upcoming session they had booked closes too. Their records are kept, and past partners can still open their past session pages. An admin can restore the member’s access. Sessions and bookings that were canceled stay canceled.</li>
      <li><strong>Signing out.</strong> This removes the PeerMock cookies listed above from the browser you are using, even if our sign-in service can’t be reached. A PeerMock page still loading in another tab can put back the cookie that keeps you signed in, so open <a href="/community">the community page</a> afterwards and sign out again if it doesn’t ask you to sign in. Normally, signing out also signs you out in every other browser, and each one drops the cookie that keeps it signed in the next time it opens PeerMock. If the sign-in service doesn’t confirm the sign-out, we tell you. Your other browsers may then stay signed in, and the session this browser used may also stay valid at the sign-in service, until a later sign-out is confirmed. To try again, sign out in one of the other browsers, or sign in here again and sign out. Your profile and sessions are kept.</li>
    </ul>

    <Contact about="questions about privacy or your information, or to report a security or privacy problem" />
    <p>The people who maintain PeerMock’s GitHub repository receive the report and can see your GitHub username. GitHub also receives what you write, and <a href="https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement">GitHub’s privacy statement</a> explains how it handles personal data.</p>
  </article></Frame>
}
