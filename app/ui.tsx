import { profileTaken } from '@/lib/page-messages'
import { PrivateReport } from './private-report'
import { SignInMark, SignOut } from './sign-in-mark'
import Link from 'next/link'

export type Search = Promise<Record<string, string | string[] | undefined>>

export function one(value: string | string[] | undefined) {
  return typeof value === 'string' ? value : undefined
}

export function Notice({ error, done }: {error?: string; done?: string}) {
  if (error) return <p className="notice error" role="alert">{error}{error === profileTaken && <> <PrivateReport about="help" /></>}</p>
  if (done) return <p className="notice success" role="status">{done}</p>
  return null
}

// The session comes from signInMark. It is '' on a page that knows nobody is signed in.
export function Frame({ children, session, signedIn = false, member = false, admin = false }: {
  children: React.ReactNode; session?: string; signedIn?: boolean; member?: boolean; admin?: boolean
}) {
  return <>
    {session !== undefined && <SignInMark session={session} at={Date.now()} />}
    <a className="skip-link" href="#main-content">Skip to main content</a>
    <header className="header"><div className="shell nav">
      <Link className="brand" href={signedIn ? '/community' : '/'}><span className="brand-icon" aria-hidden="true">↗</span>PeerMock</Link>
      <nav aria-label="Main navigation">
        {member && <><Link href="/community">Find a session</Link><Link href="/community?tab=mine">My sessions</Link></>}
        {admin && <Link href="/admin">Admin</Link>}
        {signedIn ? <SignOut /> : <Link href="/login">Sign in</Link>}
      </nav>
    </div></header>
    <main id="main-content" tabIndex={-1} className="shell main">{children}</main>
    <footer className="footer"><div className="shell">
      <a href="https://github.com/jackchenwsu/peermock/discussions" target="_blank" rel="noreferrer" aria-describedby="feedback-note">Send feedback</a>
      <p id="feedback-note" className="hint">Public on GitHub, and you’ll need an account. Don’t include private details.</p>
      {!signedIn && <nav className="legal-links" aria-label="Privacy and terms"><Link href="/privacy">Privacy policy</Link><Link href="/terms">Terms of service</Link></nav>}
    </div></footer>
  </>
}
