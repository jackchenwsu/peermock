import { contactEmail, isEmail, lastUpdated } from '@/lib/legal'

export function ContactEmail() {
  return isEmail(contactEmail) ? <a href={`mailto:${contactEmail}`}>{contactEmail}</a> : <strong>{contactEmail}</strong>
}

export function LastUpdated() {
  return <p>Last updated: {lastUpdated}</p>
}
