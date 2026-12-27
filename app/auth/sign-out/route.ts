import { cookies } from 'next/headers'
import type { NextRequest } from 'next/server'
import { googleCookie } from '@/lib/google'
import { signedOutHere } from '@/lib/login-messages'
import { endSessions, isSignInCookie } from '@/lib/session'

function fromThisSite({ headers }: NextRequest) {
  const site = headers.get('sec-fetch-site')
  if (site) return site === 'same-origin'
  const origin = headers.get('origin')
  return !origin || (URL.canParse(origin) && new URL(origin).host === (headers.get('x-forwarded-host') ?? headers.get('host')))
}

// A route rather than a server action, so proxy can leave this request alone. A refresh there could delay it or store a new session.
export async function POST(request: NextRequest) {
  if (!fromThisSite(request)) return new Response(null, { status: 403 })
  const jar = await cookies()
  const values = jar.getAll()
  const confirmed = await endSessions(values)
  // Browsers can ignore a removal that lacks the Secure attribute the cookie was set with. Supabase sets its own without it.
  const removed = { path: '/', sameSite: 'lax' as const, maxAge: 0 }
  for (const { name } of values) if (isSignInCookie(name)) jar.set(name, '', removed)
  for (const name of ['pm_email', 'pm_invite', 'pm_new_invite', googleCookie]) {
    jar.set(name, '', { ...removed, httpOnly: true, secure: process.env.NODE_ENV === 'production' })
  }
  return new Response(null, {
    status: 303,
    headers: { Location: confirmed ? '/' : `/login?error=${encodeURIComponent(signedOutHere)}`, 'Cache-Control': 'private, no-store' },
  })
}
