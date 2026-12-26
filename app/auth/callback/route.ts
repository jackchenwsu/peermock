import { isAuthRetryableFetchError, type AuthError } from '@supabase/supabase-js'
import { cookies } from 'next/headers'
import type { NextRequest } from 'next/server'
import { auth, signedInPath } from '@/lib/auth'
import { loginFlow } from '@/lib/domain'
import { googleClient, googleCookie, googleEnabled, googleProblemPath, readGoogleFlow, type GoogleFlow, type GoogleProblem } from '@/lib/google'

function problem(error: AuthError | null): GoogleProblem {
  return isAuthRetryableFetchError(error) || (error?.status ?? 0) >= 500 ? 'unreachable' : 'failed'
}

async function finish(query: URLSearchParams, flow: GoogleFlow | undefined): Promise<GoogleProblem | { userId: string }> {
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

  // Supabase can hold a Google account apart from the member with the same address. It then has no email here.
  if (!exchanged.data.user.email) return 'separate'

  // Only these two go on to the site session, which leaves the Google tokens behind.
  const { access_token, refresh_token } = exchanged.data.session
  const { error } = await (await auth()).auth.setSession({ access_token, refresh_token })
  if (error) return problem(error)
  return { userId: exchanged.data.user.id }
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams
  const jar = await cookies()
  const flow = readGoogleFlow(jar.get(googleCookie)?.value)
  jar.delete(googleCookie)
  const result = await finish(query, flow).catch((): GoogleProblem => 'unreachable')
  if (typeof result === 'object') jar.delete('pm_email')
  // A relative address always stays on this site. The empty fragment replaces the one holding Supabase's error text.
  const location = typeof result === 'object'
    ? await signedInPath(result.userId, flow?.session)
    : `${googleProblemPath(loginFlow(query.get('mode')), result, flow?.session)}#`
  return new Response(null, {
    status: 303,
    headers: { Location: location, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
  })
}
