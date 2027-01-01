'use server'

import { randomBytes } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { auth, inviteDigest, requireUser, signedInPath, user, validInvite } from '@/lib/auth'
import { transaction } from '@/lib/db'
import { adminPath, id, InputError, inviteFor, kinds, linkedin, loginFlow, loginPath, meetingUrl, pageNumber, returnSession, text, type Kind } from '@/lib/domain'
import { googleClient, googleCookie, googleEnabled, googleProblemPath, siteUrl } from '@/lib/google'
import * as store from '@/lib/store'
import { loginDone, loginErrors } from '@/lib/login-messages'
import { newerFeedback, type Messages } from '@/lib/page-messages'

function flash<Key extends keyof Messages>(path: string, key: Key, message: Messages[Key]): never {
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

// Gives the fields named with ownField their plain names, and returns the member they belong to.
// A page opened before those names were introduced has only plain ones, so nobody can tell whose text it holds.
function takeOwnFields(form: FormData) {
  let owner: string | undefined
  for (const [name, value] of [...form]) {
    const [plain, member] = name.split('.')
    if (!member) continue
    form.append(plain, value)
    owner = member
  }
  return owner
}

// The first is for a form that stays on screen with its text, the second for the new page that replaces it.
const outdated = {
  kept: 'This page is out of date, so nothing was saved. Copy what you wrote, reload the page and enter it again.',
  replaced: 'That page was out of date, so nothing was saved. Make your changes again on this page.',
} as const

// The signed-in member, if the form is theirs. Otherwise nothing is saved and they get their own page.
async function requireOwner(form: FormData, path: string) {
  const actor = await requireUser()
  const owner = takeOwnFields(form)
  if (!owner) flash(path, 'error', outdated.replaced)
  if (owner !== actor.id) redirect(path)
  return actor
}

const options = { httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', path: '/' }

function signIn(form: FormData) {
  const mode = loginFlow(form.get('mode'))
  const values = form.getAll('mock')
  return { mode, session: values.length === 1 ? returnSession(mode, values[0]) : undefined }
}

export async function sendCode(form: FormData) {
  const { mode, session } = signIn(form)
  await perform(loginPath(mode, undefined, session), async () => {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || !process.env.DATABASE_URL) {
      throw new InputError(loginErrors.notConfigured)
    }
    const jar = await cookies()
    const email = text(form, 'email', 'Email', 254).toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new InputError(loginErrors.emailInvalid)
    let digest = ''
    if (mode === 'join') {
      digest = inviteDigest(text(form, 'invite', 'invite code', 100))
      if (!await validInvite(digest)) throw new InputError(loginErrors.inviteInvalid)
    }
    const { error } = await (await auth()).auth.signInWithOtp({ email, options: { shouldCreateUser: mode === 'join' } })
    if (error && (mode === 'join' || error.status === 429 || (error.status ?? 0) >= 500)) {
      throw new InputError(loginErrors.sendFailed)
    }
    jar.set('pm_email', email, { ...options, maxAge: 600 })
    if (digest) jar.set('pm_invite', JSON.stringify({ email, digest }), { ...options, maxAge: 1800 })
  })
  redirect(loginPath(mode, 'code', session))
}

export async function resendCode(form: FormData) {
  const { mode, session } = signIn(form)
  const path = loginPath(mode, 'code', session)
  await perform(path, async () => {
    const jar = await cookies()
    const email = jar.get('pm_email')?.value
    if (!email) throw new InputError(loginErrors.emailMissing)
    const { error } = await (await auth()).auth.signInWithOtp({ email, options: { shouldCreateUser: false } })
    if (error?.status === 429) throw new InputError(loginErrors.resendTooSoon)
    if ((error?.status ?? 0) >= 500) throw new InputError(loginErrors.sendFailed)
    jar.set('pm_email', email, { ...options, maxAge: 600 })
  })
  flash(path, 'done', loginDone.resent)
}

export async function verifyCode(form: FormData) {
  const { mode, session } = signIn(form)
  const userId = await perform(loginPath(mode, 'code', session), async () => {
    const jar = await cookies()
    const email = jar.get('pm_email')?.value
    const token = text(form, 'code', 'verification code', 10, 6)
    if (!email || !/^\d{6,10}$/.test(token)) throw new InputError(loginErrors.codeMissing)
    const { data, error } = await (await auth()).auth.verifyOtp({ email, token, type: 'email' })
    if (error) throw new InputError(loginErrors.codeInvalid)
    jar.delete('pm_email')
    return data.user?.id
  })
  redirect(await signedInPath(userId, session))
}

export async function continueWithGoogle(form: FormData) {
  const { mode, session } = signIn(form)
  if (!googleEnabled()) redirect(googleProblemPath(mode, 'off', session))
  let location: string | null = null
  try {
    const callback = siteUrl('/auth/callback')
    if (mode === 'join') callback.searchParams.set('mode', mode)
    const { client, items } = googleClient()
    const { data } = await client.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: callback.href, skipBrowserRedirect: true } })
    // Asked from here first, so a disabled provider or an outage shows our message instead of a raw error page.
    const response = await fetch(data.url!, { redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10_000) })
    location = response.headers.get('location')
    // The callback address stays fixed because Supabase only allows exact ones, so the session is kept here.
    // It outlasts the time Supabase allows for signing in, so an expired attempt can still be retried with it.
    if (location) (await cookies()).set(googleCookie, JSON.stringify({ mode, session, items: items() }), { ...options, maxAge: session ? 3600 : 600 })
  } catch {}
  redirect(location ?? googleProblemPath(mode, 'unreachable', session))
}

export async function submitProfile(form: FormData) {
  const actor = await requireOwner(form, '/community?tab=profile')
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
  const actor = await requireOwner(form, '/community?tab=publish')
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

// With stored, the draft was not saved because this newer feedback is.
export type Rejected<Draft> = { error: string; draft: Draft; stored?: FeedbackDraft }
// Saved feedback comes with its version. Null means a saved report.
export type Answer<Draft> = Rejected<Draft> | { saved: string } | null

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
// A duplicate report still returns its draft, so the member can add to it. So does feedback that would replace a newer version.
async function respond<Draft>(
  form: FormData, owner: string | undefined, draft: Draft, signedOut: Messages['error'], done: Messages['done'], response: () => Parameters<typeof store.respond>[2],
): Promise<Answer<Draft>> {
  // Next.js adds this header when its scripts send the form.
  const scripted = (await headers()).has('next-action')
  const actor = scripted ? await user() : await requireUser()
  const mine = owner === actor?.id
  // Without scripts, the page comes back as the signed-in member's own.
  if (!mine && !scripted) {
    if (!owner) flash(`/mock/${id(form)}`, 'error', outdated.replaced)
    return null
  }
  try {
    if (!owner) throw new InputError(outdated.kept)
    if (!actor || !mine) throw new InputError(signedOut)
    const booking = id(form)
    const values = response()
    const save = () => store.respond(actor.id, booking, values)
    const result = await (scripted ? save() : perform(`/mock/${booking}`, save))
    if (result === 'duplicate') {
      throw new InputError('This report was not saved again. We already have one from you with exactly this text. If you have something new to add, change the text first.')
    }
    if (typeof result === 'object' && 'stored' in result) {
      // The browser may have kept a page with an older version than this one.
      revalidatePath(`/mock/${booking}`)
      // The member now sees the stored version, so sending the draft again may replace it.
      return { error: newerFeedback, draft: { ...draft, version: result.stored.version }, stored: result.stored }
    }
    // After a rejection clears the address, the browser would otherwise reuse the page from an earlier save.
    revalidatePath(`/mock/${booking}`)
    // A redirect makes Next.js rebuild the page, which would drop everything typed since. The form shows the message itself.
    if (scripted) return result === 'saved' ? null : result
  } catch (error) {
    if (error instanceof InputError) return { error: error.message, draft }
    throw error
  }
  flash(`/mock/${id(form)}`, 'done', done)
}

export type FeedbackDraft = store.Feedback

export async function saveFeedback(_previous: Answer<FeedbackDraft>, form: FormData) {
  const owner = takeOwnFields(form)
  // An empty version always comes first. Alone, it means that the form lost the one it started from.
  const draft = { outcome: field(form, 'outcome'), note: multiline(form, 'note'), version: String(form.getAll('version').at(-1) ?? '') }
  return respond(form, owner, draft, 'You’re signed out. Sign in again in another tab, then save here.', 'Feedback saved.', () => {
    if (!['completed', 'no_show'].includes(draft.outcome)) throw new InputError('Choose a session outcome.')
    return { outcome: draft.outcome, note: text(form, 'note', 'feedback', 1200, 0), version: draft.version }
  })
}

export type ReportDraft = { reason: string }

export async function reportBooking(_previous: Answer<ReportDraft>, form: FormData) {
  const owner = takeOwnFields(form)
  const draft = { reason: multiline(form, 'reason') }
  return respond(form, owner, draft, 'You’re signed out. Sign in again in another tab, then submit here.', 'Report submitted.', () => (
    { reason: text(form, 'reason', 'report reason', 600, 4) }
  ))
}

export async function reviewApplication(form: FormData) {
  const actor = await requireOwner(form, '/admin')
  await perform('/admin', async () => {
    const approve = form.get('decision') === 'approve'
    const reason = text(form, 'reason', 'notes', 600, approve ? 0 : 4)
    await store.review(actor.id, id(form), approve, reason)
  })
  flash('/admin', 'done', 'Application updated.')
}

// Keeps an admin on the pages of reports and suspended members they were looking at.
const shownPages = (form: FormData) => adminPath(pageNumber(form.get('page')), pageNumber(form.get('suspended')))

export async function moderate(form: FormData) {
  const actor = await requireUser()
  const path = shownPages(form)
  await perform(path, async () => {
    if (form.get('decision') !== 'resolve') throw new InputError('Invalid action.')
    await transaction(async (client) => {
      await store.requireMember(actor.id, client, true)
      await client.query('update peermock.reports set resolved_at=now() where id=$1 and resolved_at is null', [id(form)])
    })
  })
  flash(path, 'done', 'Report updated.')
}

// What the admin's page showed. The store checks it, and a missing value never matches.
const shown = (form: FormData, name: string) => String(form.get(name) ?? '')

export async function suspendAccount(form: FormData) {
  const actor = await requireUser()
  const path = shownPages(form)
  await perform(path, () => store.suspend(actor.id, shown(form, 'subject'), shown(form, 'report'), shown(form, 'version')))
  flash(path, 'done', 'Account suspended.')
}

export async function restoreAccess(form: FormData) {
  const actor = await requireUser()
  const path = shownPages(form)
  await perform(path, () => store.restore(actor.id, shown(form, 'id'), shown(form, 'version')))
  flash(path, 'done', 'Access restored.')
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
