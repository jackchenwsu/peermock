import { combineChunks, createChunks, isChunkLike, stringFromBase64URL, stringToBase64URL, type CookieOptions } from '@supabase/ssr'

type Cookie = { name: string; value: string; options?: CookieOptions }
type Tokens = { access_token: string; refresh_token: string }
type Store = { getAll: () => { name: string; value: string }[]; set: (values: Cookie[]) => void }

const prefix = 'base64-'

function claims(token: string) {
  try {
    const value = JSON.parse(stringFromBase64URL(token.split('.')[1]))
    return value && typeof value === 'object' ? value : undefined
  } catch {
    return undefined
  }
}

// Profile fields in the token that this app does not need. Undefined means the token could not be read.
export function extraFields(token: string): string[] | undefined {
  const value = claims(token)
  if (!value) return undefined
  const same = (one: unknown, other: unknown) => typeof one === 'string' && one.toLowerCase() === String(other).toLowerCase()
  return Object.entries(value.user_metadata ?? {}).filter(([key, field]) => {
    if (key === 'email') return !same(field, value.email)
    // Email sign-ups repeat the user ID here.
    if (key === 'sub') return !same(field, value.sub)
    return !['email_verified', 'phone_verified'].includes(key) || typeof field !== 'boolean'
  }).map(([key]) => key)
}

function send(path: string, method: string, body: unknown, signal: AbortSignal, token?: string) {
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!
  return fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/${path}`, {
    method, signal, cache: 'no-store', body: JSON.stringify(body),
    headers: { apikey: key, 'Content-Type': 'application/json', ...token && { Authorization: `Bearer ${token}` } },
  })
}

async function request(...values: Parameters<typeof send>) {
  const response = await send(...values)
  if (!response.ok) throw new Error('Session request failed')
  return response.json()
}

// Removes the extra fields and gets a new token, then checks that token too.
async function trim(tokens: Tokens, parent?: string) {
  const signal = AbortSignal.timeout(5_000)
  for (let attempt = 0; ; attempt++) {
    const extra = extraFields(tokens.access_token)
    if (extra?.length === 0) return { tokens, ready: true }
    if (!extra || attempt === 2) return { tokens, ready: false }
    try {
      await request('user', 'PUT', { data: Object.fromEntries(extra.map((key) => [key, null])) }, signal, tokens.access_token)
      // Supabase answers the parent of the current refresh token with that same current token, so other requests
      // still holding the parent stay valid however long this takes.
      const { access_token, refresh_token } = await request('token?grant_type=refresh_token', 'POST', { refresh_token: parent ?? tokens.refresh_token }, signal)
      if (typeof access_token !== 'string' || typeof refresh_token !== 'string') return { tokens, ready: false }
      tokens = { access_token, refresh_token }
    } catch {
      return { tokens, ready: false }
    }
  }
}

const decode = (value: string) => JSON.parse(value.startsWith(prefix) ? stringFromBase64URL(value.slice(prefix.length)) : value)
const read = (key: string, values: { name: string; value: string }[]) =>
  combineChunks(key, async (name) => values.find((cookie) => cookie.name === name)?.value)

const cookieKey = () => `sb-${new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname.split('.')[0]}-auth-token`

// Stays the same when the session is renewed.
export async function sessionId(values: { name: string; value: string }[]): Promise<string | undefined> {
  const stored = await read(cookieKey(), values)
  return stored ? claims(decode(stored).access_token)?.session_id : undefined
}

// Every session cookie is written here, and only after its final token has been checked.
// With `refreshing`, the stored session is being renewed and stays untouched when the new one is not ready.
export function sessionCookies({ getAll, set }: Store, { refreshing = false } = {}) {
  // Only the server reads these cookies.
  const store: Store = {
    getAll,
    set: (values) => set(values.map((cookie) => ({ ...cookie, options: { ...cookie.options, httpOnly: true } }))),
  }
  let latest: { token: string; written: Promise<void> } | undefined

  async function write(key: string, session: Tokens, other: Cookie[], options?: CookieOptions) {
    const stored = refreshing ? await read(key, store.getAll()) : undefined
    const { tokens, ready } = await trim(session, stored && decode(stored).refresh_token)
    if (!ready && refreshing) return
    const { sub, exp } = claims(tokens.access_token) ?? {}
    const chunks = createChunks(key, prefix + stringToBase64URL(JSON.stringify({
      // Without a token that may be kept, the next request uses the refresh token to try again.
      access_token: ready ? tokens.access_token : '',
      refresh_token: tokens.refresh_token,
      expires_at: ready ? exp : 1,
      token_type: 'bearer',
      // A session with no user makes the client look it up on every request.
      user: { id: sub },
    })))
    const old = store.getAll().filter(({ name }) => isChunkLike(name, key) && !chunks.some((chunk) => chunk.name === name))
    store.set([
      ...other,
      ...old.map(({ name }) => ({ name, value: '', options: { ...options, maxAge: 0 } })),
      ...chunks.map((chunk) => ({ ...chunk, options })),
    ])
  }

  return {
    getAll: store.getAll,
    async setAll(values: Cookie[]) {
      const next = values.find(({ name, value }) => value && !name.endsWith('-code-verifier'))
      if (!next) return store.set(values)
      const key = next.name.replace(/\.\d+$/, '')
      const session: Tokens = decode((await read(key, values.filter(({ value }) => value)))!)
      // The client can ask for the same write more than once, also while the first is still running.
      if (latest?.token !== session.refresh_token) {
        const other = values.filter(({ name }) => !isChunkLike(name, key))
        latest = { token: session.refresh_token, written: write(key, session, other, next.options) }
      }
      await latest.written
    },
  }
}

export const isSignInCookie = (name: string) => /^sb-.+-(auth-token|code-verifier)(\.\d+)?$/.test(name)
export const hasSession = (values: { name: string }[]) => values.some(({ name }) => /^sb-.+-auth-token(\.\d+)?$/.test(name))

// Supabase's answers for a session that no longer exists.
const ended = ['session_not_found', 'session_expired', 'refresh_token_not_found', 'user_not_found']

async function confirms(response: Response) {
  if (response.ok) return true
  const { code, error_code } = await response.json()
  return ended.includes(error_code ?? code)
}

// Signs the member out in every browser. False means Supabase did not confirm it in time.
// The Supabase client would retry a failed refresh for up to 30 seconds and take any 401, 403 or 404 as confirmation.
// This never writes cookies, so a late answer cannot bring a session back.
export async function endSessions(values: { name: string; value: string }[]) {
  let session: Tokens & { expires_at?: number }
  try {
    session = decode((await read(cookieKey(), values))!)
    if (!session.refresh_token) return true
  } catch {
    return true
  }
  const signal = AbortSignal.timeout(5_000)
  try {
    let token = session.access_token
    if (!token || (session.expires_at ?? 0) < Date.now() / 1000 + 30) {
      const response = await send('token?grant_type=refresh_token', 'POST', { refresh_token: session.refresh_token }, signal)
      if (!response.ok) return await confirms(response)
      token = (await response.json()).access_token
    }
    return await confirms(await send('logout?scope=global', 'POST', {}, signal, token))
  } catch {
    return false
  }
}
