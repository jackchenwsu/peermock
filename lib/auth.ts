import { createHash } from 'node:crypto'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { cache } from 'react'
import { db } from './db'
import { loginPath, returnSession } from './domain'
import { sessionCookies } from './session'
import { member } from './store'

// For signing in, where cookies can be written.
export async function auth() {
  const jar = await cookies()
  const client = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: sessionCookies({
      getAll: () => jar.getAll(),
      set: (values) => { for (const { name, value, options } of values) jar.set(name, value, options) },
    }),
  })
  // Before this finishes, signing in returns without waiting for the session cookie.
  await client.auth.initialize()
  return client
}

// `failed` means that Supabase could not tell whether the session is still valid.
export const currentUser = cache(async () => {
  const jar = await cookies()
  if (!jar.getAll().some(({ name }) => name.startsWith('sb-'))) return { user: null, failed: false }
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) return { user: null, failed: false }
  // Only proxy stores a refreshed session.
  const client = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    cookies: { getAll: () => jar.getAll(), setAll() {} },
  })
  const { data, error } = await client.auth.getUser()
  const refused = error?.status && error.status >= 400 && error.status < 500 && error.status !== 429
  return { user: data.user, failed: Boolean(error && !refused) }
})

export const user = async () => (await currentUser()).user

export async function requireUser(session?: string) {
  const current = await user()
  if (!current) redirect(loginPath('login', undefined, session))
  return current
}

// Where a finished sign-in leads. The session page decides what a member sees there.
// Anyone who still has to join or wait for review continues on the community page, as does a suspended member.
export async function signedInPath(userId: string | undefined, session: string | undefined) {
  const mock = returnSession('login', session)
  if (!mock || !userId) return '/community'
  // The person is already signed in, so a failed lookup must not look like a failed sign-in.
  const current = await member(userId).catch(() => undefined)
  return current?.approved_at && !current.suspended ? `/mock/${mock}` : '/community'
}

export function inviteDigest(code: string) {
  return createHash('sha256').update(code).digest('hex')
}

export async function validInvite(digest: string) {
  const { rowCount } = await db().query('select 1 from peermock.invite where digest=$1', [digest])
  return Boolean(rowCount)
}
