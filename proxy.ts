import { createServerClient } from '@supabase/ssr'
import { NextRequest, NextResponse } from 'next/server'
import { googleCookie, googleEnabled, googleProblemPath, readGoogleFlow, siteUrl } from './lib/google'
import { sessionCookies } from './lib/session'

export async function proxy(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl
  // Supabase returns to the home page when it no longer recognizes a Google sign-in.
  if (pathname === '/' && (searchParams.has('error') || searchParams.has('code')) && googleEnabled()) {
    const flow = readGoogleFlow(request.cookies.get(googleCookie)?.value)
    const failed = NextResponse.redirect(siteUrl(`${googleProblemPath(flow?.mode ?? 'login', 'failed', flow?.session)}#`), 303)
    failed.cookies.delete(googleCookie)
    failed.headers.set('Cache-Control', 'private, no-store')
    return failed
  }
  let response = NextResponse.next({ request })
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) return response
  if (!request.cookies.getAll().some(({ name }) => name.startsWith('sb-'))) return response
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: sessionCookies({
      getAll: () => request.cookies.getAll(),
      set(values) {
        for (const { name, value } of values) request.cookies.set(name, value)
        response = NextResponse.next({ request })
        for (const { name, value, options } of values) response.cookies.set(name, value, options)
        response.headers.set('Cache-Control', 'private, no-store')
      },
    }, { refreshing: true }),
  })
  await supabase.auth.getUser()
  return response
}

// A link prefetch must not store a session: its answer can arrive after signing out and would bring the session back.
export const config = {
  matcher: [{
    source: '/((?!api/cron|auth/callback|auth/sign-out|_next/static|_next/image|favicon.ico).*)',
    missing: [{ type: 'header', key: 'next-router-prefetch' }],
  }],
}
