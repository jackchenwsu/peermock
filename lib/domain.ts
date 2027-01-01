import type { Messages } from './page-messages'

export const kinds = ['Coding', 'System Design', 'Behavioral'] as const
export type Kind = (typeof kinds)[number]

export class InputError extends Error {
  declare message: Messages['error']
  constructor(message: Messages['error']) { super(message) }
}

type LengthMessage<Label extends string, Min extends number, Max extends number> = `${Label} must be between ${Min} and ${Max} characters.`

// TypeScript rejects the label when page-messages doesn't list the message for these limits.
export function text<Label extends string, Max extends number, Min extends number = 1>(
  form: FormData, name: string,
  label: [LengthMessage<Label, Min, Max>] extends [Messages['error']] ? Label : never, max: Max, min = 1 as Min,
) {
  const value = form.get(name)
  const clean = typeof value === 'string' ? value.trim() : ''
  const length = Array.from(clean).length
  if (length < min || length > max) throw new InputError(`${label} must be between ${min} and ${max} characters.` as Messages['error'])
  return clean
}

export function id(form: FormData, name = 'id') {
  const value = form.get(name)
  if (typeof value !== 'string' || !isId(value)) throw new InputError('Record not found.')
  return value
}

// The name of a form field that belongs to one member. Every field a signed-in member can edit uses it.
// Hidden fields keep plain names.
export function ownField(name: string, member: string) {
  return `${name}.${member}`
}

export function pageNumber(value: unknown) {
  return typeof value === 'string' && /^[1-9]\d{0,5}$/.test(value) ? Number(value) : 1
}

// Each list on the admin page has its own pages, and moving through one keeps the place in the other.
export function adminPath(reports: number, suspended: number) {
  const query = [reports > 1 && `reports=${reports}`, suspended > 1 && `suspended=${suspended}`].filter(Boolean).join('&')
  return query ? `/admin?${query}` : '/admin'
}

export function isId(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}

export type LoginFlow = 'join' | 'login'

// The value comes from URLs and form fields. It only selects a page and never grants access.
export function loginFlow(value: unknown): LoginFlow {
  return value === 'join' ? 'join' : 'login'
}

// The session page to open after signing in. Only its ID is passed along and the path is built here,
// so no value can lead to another page or site. Joining never carries one.
export function returnSession(flow: LoginFlow, value: unknown) {
  return flow === 'login' && typeof value === 'string' && isId(value) ? value : undefined
}

export function loginPath(flow: LoginFlow, step?: 'code', session?: string) {
  const mock = returnSession(flow, session)
  const query = [flow === 'join' && 'mode=join', step && `step=${step}`, mock && `mock=${mock}`].filter(Boolean).join('&')
  return query ? `/login?${query}` : '/login'
}

// The invite entered with one email address does not cover an account that signed in with another.
export function inviteFor(cookie: string | undefined, email: string | undefined): string | undefined {
  try {
    const invite = JSON.parse(cookie ?? '')
    return email && invite?.email === email.toLowerCase() ? invite.digest : undefined
  } catch {
    return undefined
  }
}

export function linkedin(value: string) {
  const invalid = () => new InputError('Enter a valid LinkedIn profile URL, such as https://www.linkedin.com/in/your-name.')
  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`)
  } catch {
    throw invalid()
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port ||
      !/^(?:[a-z]{2,3}\.|www\.)?linkedin\.com$/i.test(url.hostname)) throw invalid()
  let slug: string
  try {
    slug = decodeURIComponent(/^\/in\/([^/]+)\/?$/i.exec(url.pathname)?.[1] ?? '')
  } catch {
    throw invalid()
  }
  if (!/^[\p{L}\p{N}\p{M}_-]{1,150}$/u.test(slug)) throw invalid()
  return `https://www.linkedin.com/in/${encodeURIComponent(slug.normalize('NFC').toLowerCase())}`
}

export function meetingUrl(value: string) {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new InputError('Enter a valid HTTPS meeting link.')
  }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.')) {
    throw new InputError('Enter a valid HTTPS meeting link.')
  }
  return url.href
}

export function calendarEvent(id: string, kind: Kind, startsAt: Date, origin: string) {
  const stamp = (date: Date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//PeerMock//Mock Interview//EN',
    'BEGIN:VEVENT', `UID:${id}@peermock`, `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(startsAt)}`, `DTEND:${stamp(new Date(startsAt.getTime() + 3600000))}`,
    `SUMMARY:PeerMock - ${kind}`, `URL:${origin}/mock/${id}`,
    'END:VEVENT', 'END:VCALENDAR', '',
  ].join('\r\n')
}

export function localStart(value: string) {
  const instant = new Date(value)
  if (Number.isNaN(instant.valueOf())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  const wallTime = `${instant.getFullYear()}-${pad(instant.getMonth() + 1)}-${pad(instant.getDate())}T${pad(instant.getHours())}:${pad(instant.getMinutes())}`
  return value === wallTime ? instant.toISOString() : ''
}
