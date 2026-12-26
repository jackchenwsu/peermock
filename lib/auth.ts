import { createHash } from 'node:crypto'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { cache } from 'react'
import { db } from './db'
import { sessionCookies } from './session'

// For signing in and out, where cookies can be written.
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

export const user = cache(async () => {
  const jar = await cookies()
  if (!jar.getAll().some(({ name }) => name.startsWith('sb-'))) return null
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) return null
  // Only proxy stores a refreshed session.
  const client = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    cookies: { getAll: () => jar.getAll(), setAll() {} },
  })
  const { data } = await client.auth.getUser()
  return data.user
})

export async function requireUser() {
  const current = await user()
  if (!current) redirect('/login')
  return current
}

export function inviteDigest(code: string) {
  return createHash('sha256').update(code).digest('hex')
}

export async function validInvite(digest: string) {
  const { rowCount } = await db().query('select 1 from peermock.invite where digest=$1', [digest])
  return Boolean(rowCount)
}
