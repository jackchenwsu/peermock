import Link from 'next/link'
import { cookies } from 'next/headers'
import { resendCode, sendCode, verifyCode } from '../actions'
import { loginFlow, loginPath } from '@/lib/domain'
import { loginNotice } from '@/lib/login-messages'
import { Frame, Notice, type Search } from '../ui'

export default async function Login({ searchParams }: {searchParams: Search}) {
  const query = await searchParams
  const mode = loginFlow(query.mode)
  const join = mode === 'join'
  const email = query.step === 'code' ? (await cookies()).get('pm_email')?.value : undefined
  return <Frame><section className="narrow">
    <h1>{email ? 'Verify your email' : join ? 'Join PeerMock' : 'Member sign in'}</h1>
    <Notice {...loginNotice(query)} />
    {/* Distinct keys stop React from reusing an input, and the text typed in it, between the two forms. */}
    {email ? <form key="verify" className="panel stack" action={verifyCode}>
      <input type="hidden" name="mode" value={mode} />
      <p>A verification code was sent to <strong>{email}</strong>. It expires in 10 minutes.</p>
      <label>Email verification code<input name="code" inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9]{6,10}" /></label>
      <button>Verify and continue</button>
      <Link href={loginPath(mode)}>Use a different email</Link>
    </form> : <form key="start" className="panel stack" action={sendCode}>
      <input type="hidden" name="mode" value={mode} />
      <label>Email<input name="email" type="email" autoComplete="email" maxLength={254} required /></label>
      {join && <div>
        <label>Community invite code<input name="invite" required maxLength={100} aria-describedby="invite-hint" /></label>
        <p id="invite-hint" className="hint">Ask your community organizer for an invite code. We’ll email you a separate verification code.</p>
      </div>}
      <button>Send verification code</button>
      <Link href={loginPath(join ? 'login' : 'join')}>{join ? 'Already a member? Sign in' : 'New to PeerMock? Request to join'}</Link>
    </form>}
    {email && <form className="section-gap" action={resendCode}><input type="hidden" name="mode" value={mode} /><button className="secondary">Resend verification code</button></form>}
  </section></Frame>
}
