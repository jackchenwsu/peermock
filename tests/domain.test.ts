import assert from 'node:assert/strict'
import test from 'node:test'
import { calendarEvent, linkedin, localStart, meetingUrl } from '../lib/domain'

test('canonicalizes LinkedIn profile URL variants and rejects other paths or origins', () => {
  const canonical = 'https://www.linkedin.com/in/first-last'
  assert.equal(linkedin('linkedin.com/in/First-Last'), canonical)
  assert.equal(linkedin('https://uk.linkedin.com/in/first-last/?trk=share#about'), canonical)
  assert.equal(linkedin('https://linkedin.com/in/A%CC%81'), 'https://www.linkedin.com/in/%C3%A1')
  for (const invalid of [
    'https://www.linkedin.com/company/acme', 'https://www.linkedin.com.evil.test/in/alice',
    'https://linkedin.com@evil.test/in/alice', 'https://linkedin.com/in/alice%2fevil',
  ]) assert.throws(() => linkedin(invalid))
})

test('accepts HTTPS meeting links and writes a calendar event without the private meeting URL', () => {
  assert.equal(meetingUrl('https://meet.example.com/abc'), 'https://meet.example.com/abc')
  assert.throws(() => meetingUrl('javascript:alert(1)'))
  assert.throws(() => meetingUrl('https://foo:bar@meet.example.com/abc'))
  const event = calendarEvent('booking', 'Coding', new Date('2026-11-01T09:30:00Z'), 'https://example.com')
  assert.match(event, /DTSTART:20261101T093000Z\r\nDTEND:20261101T103000Z/)
  assert.match(event, /URL:https:\/\/example\.com\/mock\/booking/)
})

test('converts local time across daylight saving transitions and rejects nonexistent wall times', () => {
  const previous = process.env.TZ
  process.env.TZ = 'America/Los_Angeles'
  try {
    assert.equal(localStart('2026-03-08T02:30'), '')
    assert.equal(localStart('2026-03-08T03:30'), '2026-03-08T10:30:00.000Z')
    assert.equal(localStart('2026-11-01T01:30'), '2026-11-01T08:30:00.000Z')
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
})
