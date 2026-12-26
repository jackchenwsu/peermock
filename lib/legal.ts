// Shown on /privacy and /terms. Replace both placeholders before publishing.
// While either one remains, `npm test` and `npm run build` print a notice that names this file.
export const contactEmail: string = '[contact email to be added]'
// Written like "January 5, 2027".
export const lastUpdated: string = '[date to be added]'

export function isEmail(value: string) {
  return /^[^\s@[\]<>]+@[^\s@[\]<>]+\.[a-z]{2,}$/i.test(value)
}

function isDate(value: string) {
  const date = new Date(`${value} UTC`)
  return !Number.isNaN(date.getTime()) &&
    date.toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' }) === value
}

export function legalNotice(values = { contactEmail, lastUpdated }) {
  const missing = [
    !isEmail(values.contactEmail) && 'contactEmail (a real address)',
    !isDate(values.lastUpdated) && 'lastUpdated (a date such as January 5, 2027)',
  ].filter(Boolean)
  if (!missing.length) return undefined
  return [
    'NOTICE: The privacy policy and terms are not ready to publish.',
    'They still show a placeholder. In lib/legal.ts, set:',
    ...missing.map((name) => `  - ${name}`),
  ].join('\n')
}
