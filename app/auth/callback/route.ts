import { isAuthRetryableFetchError, type AuthError } from '@supabase/supabase-js'
import { cookies } from 'next/headers'
import type { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { loginFlow } from '@/lib/domain'
import { googleClient, googleCookie, googleEnabled, googleProblemPath, readGoogleFlow, type GoogleProblem } from '@/lib/google'

// The only profile fields that may stay in the session token. Google's name, picture and account ID may not.
const keep = ['email', 'email_verified', 'phone_verified']

function problem(error: AuthError | null): GoogleProblem {
  return isAuthRetryableFetchError(error) || (error?.status ?? 0) >= 500 ? 'unreachable' : 'failed'
}

async function finish(query: URLSearchParams): Promise<GoogleProblem | undefined> {
  const jar = await cookies()
  const flow = readGoogleFlow(jar.get(googleCookie)?.value)
  jar.delete(googleCookie)
  if (!googleEnabled()) return 'off'
  if (query.has('error')) {
    if (['provider_email_needs_verification', 'email_exists'].includes(query.get('error_code') ?? '')) return 'unverified'
    return query.get('error') === 'access_denied' && !query.has('error_code') ? 'canceled' : 'failed'
  }
  const code = query.get('code')
  if (!code || !flow) return 'failed'

  const { client } = googleClient(flow.items)
  const exchanged = await client.auth.exchangeCodeForSession(code)
  if (exchanged.error) return problem(exchanged.error)

  const extra = Object.keys(exchanged.data.user.user_metadata).filter((key) => !keep.includes(key))
  const cleaned = await client.auth.updateUser({ data: Object.fromEntries(extra.map((key) => [key, null])) })
  if (cleaned.error) return problem(cleaned.error)
  // Refreshing returns an access token without the removed fields and without any Google token.
  const refreshed = await client.auth.refreshSession()
  if (refreshed.error || !refreshed.data.session) return problem(refreshed.error)

  const { access_token, refresh_token } = refreshed.data.session
  const { error } = await (await auth()).auth.setSession({ access_token, refresh_token })
  if (error) return problem(error)
  jar.delete('pm_email')
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams
  const failed = await finish(query).catch((): GoogleProblem => 'unreachable')
  // A relative address always stays on this site. The empty fragment replaces the one holding Supabase's error text.
  const location = failed ? `${googleProblemPath(loginFlow(query.get('mode')), failed)}#` : '/community'
  return new Response(null, {
    status: 303,
    headers: { Location: location, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
  })
}
