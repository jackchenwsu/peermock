'use server'

import { randomBytes } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { auth, inviteDigest, requireUser, user, validInvite } from '@/lib/auth'
import { transaction } from '@/lib/db'
import { id, InputError, inviteFor, kinds, linkedin, loginFlow, loginPath, meetingUrl, pageNumber, text, type Kind } from '@/lib/domain'
import { googleClient, googleCookie, googleEnabled, googleProblemPath, siteUrl } from '@/lib/google'
import * as store from '@/lib/store'

function flash(path: string, key: 'error' | 'done', message: string): never {
  redirect(`${path}${path.includes('?') ? '&' : '?'}${key}=${encodeURIComponent(message)}`)
}

async function perform<T>(path: string, run: () => Promise<T>) {
  try {
    return await run()
  } catch (error) {
    if (error instanceof InputError) flash(path, 'error', error.message)
    throw error
  }
}

const options = { httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', path: '/' }

export async function sendCode(form: FormData) {
  const mode = loginFlow(form.get('mode'))
  await perform(loginPath(mode), async () => {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || !process.env.DATABASE_URL) {
      throw new InputError('Sign-in is not configured yet.')
    }
    const jar = await cookies()
    const email = text(form, 'email', 'Email', 254).toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new InputError('Enter a valid email address.')
    let digest = ''
    if (mode === 'join') {
      digest = inviteDigest(text(form, 'invite', 'invite code', 100))
      if (!await validInvite(digest)) throw new InputError('That invite code is invalid. Check it and try again.')
    }
    const { error } = await (await auth()).auth.signInWithOtp({ email, options: { shouldCreateUser: mode === 'join' } })
    if (error && (mode === 'join' || error.status === 429 || (error.status ?? 0) >= 500)) {
      throw new InputError('We couldn’t send a verification code. Please try again shortly.')
    }
    jar.set('pm_email', email, { ...options, maxAge: 600 })
    if (digest) jar.set('pm_invite', JSON.stringify({ email, digest }), { ...options, maxAge: 1800 })
  })
  redirect(loginPath(mode, 'code'))
}

export async function resendCode(form: FormData) {
  const path = loginPath(loginFlow(form.get('mode')), 'code')
  await perform(path, async () => {
    const jar = await cookies()
    const email = jar.get('pm_email')?.value
    if (!email) throw new InputError('Enter your email address again.')
    const { error } = await (await auth()).auth.signInWithOtp({ email, options: { shouldCreateUser: false } })
    if (error?.status === 429) throw new InputError('Please wait 60 seconds before requesting another code.')
    if ((error?.status ?? 0) >= 500) throw new InputError('We couldn’t send a verification code. Please try again shortly.')
    jar.set('pm_email', email, { ...options, maxAge: 600 })
  })
  flash(path, 'done', 'A new verification code has been requested.')
}

export async function verifyCode(form: FormData) {
  await perform(loginPath(loginFlow(form.get('mode')), 'code'), async () => {
    const jar = await cookies()
    const email = jar.get('pm_email')?.value
    const token = text(form, 'code', 'verification code', 10, 6)
    if (!email || !/^\d{6,10}$/.test(token)) throw new InputError('Enter the code from your email, or request a new one.')
    const { error } = await (await auth()).auth.verifyOtp({ email, token, type: 'email' })
    if (error) throw new InputError('That code is invalid or expired. Check it or request a new one.')
    jar.delete('pm_email')
  })
  redirect('/community')
}

export async function continueWithGoogle(form: FormData) {
  const mode = loginFlow(form.get('mode'))
  if (!googleEnabled()) redirect(googleProblemPath(mode, 'off'))
  let location: string | null = null
  try {
    const callback = siteUrl('/auth/callback')
    if (mode === 'join') callback.searchParams.set('mode', mode)
    const { client, items } = googleClient()
    const { data } = await client.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: callback.href, skipBrowserRedirect: true } })
    // Asked from here first, so a disabled provider or an outage shows our message instead of a raw error page.
    const response = await fetch(data.url!, { redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10_000) })
    location = response.headers.get('location')
    if (location) (await cookies()).set(googleCookie, JSON.stringify({ mode, items: items() }), { ...options, maxAge: 600 })
  } catch {}
  redirect(location ?? googleProblemPath(mode, 'unreachable'))
}

export async function logout() {
  await (await auth()).auth.signOut()
  const jar = await cookies()
  jar.delete('pm_invite')
  jar.delete('pm_email')
  jar.delete('pm_new_invite')
  redirect('/')
}

export async function submitProfile(form: FormData) {
  const actor = await requireUser()
  await perform('/community?tab=profile', async () => {
    const jar = await cookies()
    const code = String(form.get('invite') ?? '').trim()
    await store.submitApplication(actor.id, {
      nickname: text(form, 'nickname', 'community name', 30, 2),
      preferences: kinds.filter((kind) => form.getAll('preferences').includes(kind)),
      linkedin: linkedin(text(form, 'linkedin', 'LinkedIn profile', 500)),
      company: text(form, 'company', 'company', 120),
      title: text(form, 'title', 'job title', 120),
      digest: code ? inviteDigest(code) : inviteFor(jar.get('pm_invite')?.value, actor.email),
    })
    jar.delete('pm_invite')
  })
  flash('/community?tab=profile', 'done', 'Profile saved.')
}

export async function publishSlot(form: FormData) {
  const actor = await requireUser()
  await perform('/community?tab=publish', async () => {
    const kind = form.get('kind') as Kind
    const instant = String(form.get('startsAt') ?? '')
    const startsAt = new Date(instant)
    if (!kinds.includes(kind)) throw new InputError('Choose an interview type.')
    if (!instant.endsWith('Z') || Number.isNaN(startsAt.getTime())) throw new InputError('Choose a valid local date and time.')
    await store.publish(actor.id, {
      kind, startsAt, topic: text(form, 'topic', 'practice topic', 240, 0),
      meeting: meetingUrl(text(form, 'meeting', 'meeting link', 1200)),
    })
  })
  flash('/community?tab=mine', 'done', 'Session published.')
}

export async function bookSlot(form: FormData) {
  const actor = await requireUser()
  const booking = await perform('/community', () => store.claim(actor.id, id(form)))
  flash(`/mock/${booking}`, 'done', 'Session booked.')
}

export async function cancelSlot(form: FormData) {
  const actor = await requireUser()
  const asAdmin = form.get('admin') === 'true'
  const path = asAdmin ? '/admin' : '/community?tab=mine'
  await perform(path, () => store.cancel(actor.id, id(form), form.get('booking') ? id(form, 'booking') : null, asAdmin))
  flash(path, 'done', 'Canceled.')
}

export type Rejected<Draft> = { error: string; draft: Draft }

function field(form: FormData, name: string) {
  const value = form.get(name)
  return typeof value === 'string' ? value : ''
}

// Browsers submit a line break as CRLF. The field counts it as one character.
function multiline(form: FormData, name: string) {
  form.set(name, field(form, name).replace(/\r\n?/g, '\n'))
  return field(form, name)
}

// A rejection returns the draft to its author, so the page can show it with the error.
// Plain values only: a page rendered before its scripts load carries the state as JSON.
// Without scripts, redirect with only the error for a signed-out member or once the store rejects.
// A duplicate report still returns its draft, so the member can add to it.
async function respond<Draft>(
  form: FormData, draft: Draft, signedOut: string, response: () => Parameters<typeof store.respond>[2],
): Promise<Rejected<Draft>> {
  // Next.js adds this header when its scripts send the form.
  const scripted = (await headers()).has('next-action')
  const actor = scripted ? await user() : await requireUser()
  try {
    if (!actor) throw new InputError(signedOut)
    const booking = id(form)
    const values = response()
    const save = () => store.respond(actor.id, booking, values)
    const result = await (scripted ? save() : perform(`/mock/${booking}`, save))
    if (result === 'duplicate') {
      throw new InputError('This report was not saved again. We already have one from you with exactly this text. If you have something new to add, change the text first.')
    }
  } catch (error) {
    if (error instanceof InputError) return { error: error.message, draft }
    throw error
  }
  const path = `/mock/${id(form)}`
  // After a rejection clears the address, the browser would otherwise reuse the page from an earlier save.
  revalidatePath(path)
  flash(path, 'done', 'Submitted.')
}

export type FeedbackDraft = { outcome: string; note: string }

export async function saveFeedback(_previous: Rejected<FeedbackDraft> | null, form: FormData) {
  const draft = { outcome: field(form, 'outcome'), note: multiline(form, 'note') }
  return respond(form, draft, 'You’re signed out. Sign in again in another tab, then save here.', () => {
    if (!['completed', 'no_show'].includes(draft.outcome)) throw new InputError('Choose a session outcome.')
    return { outcome: draft.outcome, note: text(form, 'note', 'feedback', 1200, 0) }
  })
}

export type ReportDraft = { reason: string }

export async function reportBooking(_previous: Rejected<ReportDraft> | null, form: FormData) {
  const draft = { reason: multiline(form, 'reason') }
  return respond(form, draft, 'You’re signed out. Sign in again in another tab, then submit here.', () => (
    { reason: text(form, 'reason', 'report reason', 600, 4) }
  ))
}

export async function reviewApplication(form: FormData) {
  const actor = await requireUser()
  await perform('/admin', async () => {
    const approve = form.get('decision') === 'approve'
    const reason = text(form, 'reason', 'notes', 600, approve ? 0 : 4)
    await store.review(actor.id, id(form), approve, reason)
  })
  flash('/admin', 'done', 'Application updated.')
}

export async function moderate(form: FormData) {
  const actor = await requireUser()
  const page = pageNumber(form.get('page'))
  const path = page > 1 ? `/admin?reports=${page}` : '/admin'
  await perform(path, async () => {
    const action = form.get('decision')
    if (action === 'suspend') {
      await store.suspend(actor.id, id(form, 'subject'))
      return
    }
    if (action !== 'resolve') throw new InputError('Invalid action.')
    await transaction(async (client) => {
      await store.requireMember(actor.id, client, true)
      await client.query('update peermock.reports set resolved_at=now() where id=$1 and resolved_at is null', [id(form)])
    })
  })
  flash(path, 'done', 'Report updated.')
}

export async function rotateInvite() {
  const actor = await requireUser()
  const code = randomBytes(12).toString('base64url')
  await perform('/admin', async () => {
    await transaction(async (client) => {
      await store.requireMember(actor.id, client, true)
      await client.query(`
        insert into peermock.invite (singleton,digest) values (true,$1)
        on conflict (singleton) do update set digest=excluded.digest
      `, [inviteDigest(code)])
    })
  })
  const jar = await cookies()
  jar.set('pm_new_invite', `${actor.id}:${code}`, { ...options, maxAge: 300 })
  flash('/admin', 'done', 'Invite code rotated.')
}
