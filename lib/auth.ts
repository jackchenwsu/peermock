import { createHash } from 'node:crypto'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { cache } from 'react'
import { db } from './db'

export async function auth() {
  const jar = await cookies()
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      // The user record can hold details from Google, so the cookie only gets the session tokens.
      encode: 'tokens-only',
      getAll: () => jar.getAll(),
      setAll(values) {
        try {
          for (const { name, value, options } of values) jar.set(name, value, options)
        } catch {
          // Read-only Server Components rely on proxy for session refresh.
        }
      },
    },
  })
}

export const user = cache(async () => {
  const jar = await cookies()
  if (!jar.getAll().some(({ name }) => name.startsWith('sb-'))) return null
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) return null
  const { data } = await (await auth()).auth.getUser()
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
