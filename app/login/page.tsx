import Link from 'next/link'
import { cookies, headers } from 'next/headers'
import { continueWithGoogle, resendCode, sendCode, verifyCode } from '../actions'
import { user } from '@/lib/auth'
import { loginFlow, loginPath, returnSession } from '@/lib/domain'
import { googleEnabled, inAppBrowser } from '@/lib/google'
import { loginNotice, signedOutHere } from '@/lib/login-messages'
import { hasSession } from '@/lib/session'
import { Frame, Notice, type Search } from '../ui'

export default async function Login({ searchParams }: {searchParams: Search}) {
  const query = await searchParams
  const mode = loginFlow(query.mode)
  const join = mode === 'join'
  const session = returnSession(mode, query.mock)
  const email = query.step === 'code' ? (await cookies()).get('pm_email')?.value : undefined
  const google = !email && googleEnabled()
  const inApp = google && inAppBrowser((await headers()).get('user-agent') ?? '')
  const notice = loginNotice(query)
  if (notice.error === signedOutHere && hasSession((await cookies()).getAll())) notice.error = undefined
  const flow = <>
    <input type="hidden" name="mode" value={mode} />
    {session && <input type="hidden" name="mock" value={session} />}
  </>
  return <Frame session={await user() ? undefined : ''}><section className="narrow">
    <h1>{email ? 'Verify your email' : join ? 'Join PeerMock' : 'Member sign in'}</h1>
    <Notice {...notice} />
    {google && <form key="google" className="google" action={continueWithGoogle}>
      {flow}
      {inApp && <p id="google-app" className="notice">Google may refuse to open inside this app. Use the email code below, or open {new URL(process.env.APP_URL!).host} in your normal browser.</p>}
      <button className="google-button" aria-describedby={[inApp && 'google-app', join && 'google-invite'].filter(Boolean).join(' ') || undefined}>
        <img src="/google-g.png" alt="" width={20} height={20} />Continue with Google
      </button>
      {join && <p id="google-invite" className="hint">You’ll enter your community invite code after you sign in.</p>}
      <p className="or">or use an email code</p>
    </form>}
    {/* Distinct keys stop React from reusing an input, and the text typed in it, between the two forms. */}
    {email ? <form key="verify" className="panel stack" action={verifyCode}>
      {flow}
      <p>A verification code was sent to <strong>{email}</strong>. It expires in 10 minutes.</p>
      <label>Email verification code<input name="code" inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9]{6,10}" /></label>
      <button>Verify and continue</button>
      <Link href={loginPath(mode, undefined, session)}>Use a different email</Link>
    </form> : <form key="start" className="panel stack" action={sendCode}>
      {flow}
      <label>Email<input name="email" type="email" autoComplete="email" maxLength={254} required /></label>
      {join && <div>
        <label>Community invite code<input name="invite" required maxLength={100} aria-describedby="invite-hint" /></label>
        <p id="invite-hint" className="hint">Ask your community organizer for an invite code. We’ll email you a separate verification code.</p>
      </div>}
      <button>Send verification code</button>
      <Link href={loginPath(join ? 'login' : 'join')}>{join ? 'Already a member? Sign in' : 'New to PeerMock? Request to join'}</Link>
    </form>}
    {email && <form className="section-gap" action={resendCode}>{flow}<button className="secondary">Resend verification code</button></form>}
  </section></Frame>
}
