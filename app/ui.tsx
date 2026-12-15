import Link from 'next/link'
import { logout } from './actions'

export type Search = Promise<Record<string, string | string[] | undefined>>

export function one(value: string | string[] | undefined) {
  return typeof value === 'string' ? value : undefined
}

export function Notice({ error, done }: {error?: string; done?: string}) {
  if (error) return <p className="notice error" role="alert">{error}</p>
  if (done) return <p className="notice success" role="status">{done}</p>
  return null
}

export function Frame({ children, signedIn = false, member = false, admin = false }: {
  children: React.ReactNode; signedIn?: boolean; member?: boolean; admin?: boolean
}) {
  return <>
    <a className="skip-link" href="#main-content">Skip to main content</a>
    <header className="header"><div className="shell nav">
      <Link className="brand" href={signedIn ? '/community' : '/'}><span className="brand-icon" aria-hidden="true">↗</span>PeerMock</Link>
      <nav aria-label="Main navigation">
        {member && <><Link href="/community">Find a session</Link><Link href="/community?tab=mine">My sessions</Link></>}
        {admin && <Link href="/admin">Admin</Link>}
        {signedIn ? <form action={logout}><button className="quiet">Sign out</button></form> : <Link href="/login">Sign in</Link>}
      </nav>
    </div></header>
    <main id="main-content" tabIndex={-1} className="shell main">{children}</main>
  </>
}
