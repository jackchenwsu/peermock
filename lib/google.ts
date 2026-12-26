import { createClient } from '@supabase/supabase-js'
import { loginFlow, loginPath, returnSession, type LoginFlow } from './domain'

// Holds the PKCE verifier between leaving for Google and coming back, so only the browser that started can finish.
export const googleCookie = 'pm_google'

export const googleProblems = {
  off: 'Google sign-in isn’t available. Use the email code below.',
  canceled: 'You canceled Google sign-in. Try again, or use the email code below.',
  unverified: 'Google hasn’t confirmed that this email address is yours. Use the email code below.',
  separate: 'This Google account isn’t connected to a PeerMock account. Use the email code below.',
  unreachable: 'We couldn’t reach the sign-in service. Please try again shortly.',
  failed: 'Google sign-in didn’t finish or has expired. Try again, or use the email code below.',
}
export type GoogleProblem = keyof typeof googleProblems

export function googleEnabled() {
  return process.env.GOOGLE_SIGN_IN_ENABLED === 'true' && URL.canParse(process.env.APP_URL ?? '')
}

// APP_URL is the only source for this site's address. Request headers can name another host.
export function siteUrl(path: string) {
  return new URL(path, new URL(process.env.APP_URL!).origin)
}

export function googleProblemPath(flow: LoginFlow, problem: GoogleProblem, session?: string) {
  const path = loginPath(flow, undefined, session)
  return `${path}${path.includes('?') ? '&' : '?'}error=${encodeURIComponent(googleProblems[problem])}`
}

export type GoogleFlow = { mode: LoginFlow; session?: string; items: Record<string, string> }

export function readGoogleFlow(value: string | undefined): GoogleFlow | undefined {
  try {
    const flow = JSON.parse(value ?? '')
    if (!flow?.items || typeof flow.items !== 'object') return undefined
    const mode = loginFlow(flow.mode)
    return { mode, session: returnSession(mode, flow.session), items: flow.items }
  } catch {
    return undefined
  }
}

// Everything stays in memory, so the Google tokens returned with the first session never reach a cookie.
export function googleClient(items: Record<string, string> = {}) {
  const stored = new Map(Object.entries(items))
  const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: {
      flowType: 'pkce', storageKey: 'google', persistSession: true, autoRefreshToken: false, detectSessionInUrl: false,
      storage: {
        getItem: (key) => stored.get(key) ?? null,
        setItem: (key, value) => { stored.set(key, value) },
        removeItem: (key) => { stored.delete(key) },
      },
    },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(10_000) }) },
  })
  return { client, items: () => Object.fromEntries(stored) }
}

// Google blocks sign-in inside many in-app browsers. This only adds a hint, so a wrong guess never blocks anyone.
export function inAppBrowser(userAgent: string) {
  if (/FBAN|FBAV|FB_IAB|Instagram|Threads|Barcelona|\bLine\/|MicroMessenger|\bQQ\/|Weibo|LinkedInApp|Twitter|Snapchat|Pinterest|TikTok|musical_ly|BytedanceWebview|KAKAOTALK|WhatsApp|Discord|Slack|GSA\//i.test(userAgent)) return true
  if (/Android/.test(userAgent) && /; wv\)/.test(userAgent)) return true
  return /iPhone|iPad|iPod/.test(userAgent) && /AppleWebKit/.test(userAgent) && !/Safari\//.test(userAgent)
}
