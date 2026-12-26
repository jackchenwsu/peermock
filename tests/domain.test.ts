import assert from 'node:assert/strict'
import test from 'node:test'
import { calendarEvent, InputError, linkedin, localStart, meetingUrl, text as fieldText } from '../lib/domain'

// These limits belong to no page, so their message isn't listed.
const text = fieldText as (form: FormData, name: string, label: string, max: number, min?: number) => string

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

test('writes exact UTC calendar times for a session that crosses midnight into the next year', () => {
  const event = calendarEvent('00000000-0000-4000-8000-000000000007', 'Coding', new Date('2026-12-31T23:30:00Z'), 'https://peermock.example.test')
  assert.deepEqual(event.split('\r\n').filter(line => /^DT(START|END)/.test(line)), [
    'DTSTART:20261231T233000Z', 'DTEND:20270101T003000Z',
  ])
})

test('keeps the calendar UID and session details URL when a booking is downloaded again later', t => {
  const id = '00000000-0000-4000-8000-000000000007'
  const startsAt = new Date('2026-12-31T23:30:00Z')
  t.mock.timers.enable({ apis: ['Date'] })
  for (const downloadedAt of ['2026-12-30T08:00:00Z', '2027-01-02T17:45:10Z']) {
    t.mock.timers.setTime(Date.parse(downloadedAt))
    const event = calendarEvent(id, 'Coding', startsAt, 'https://peermock.example.test')
    assert.deepEqual(event.split('\r\n').filter(line => /^(UID|URL)/.test(line)), [
      `UID:${id}@peermock`, `URL:https://peermock.example.test/mock/${id}`,
    ])
  }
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

function formWith(value: string) {
  const form = new FormData()
  form.set('name', value)
  return form
}

test('trims form text and allows a blank or missing value only when the field is optional', () => {
  assert.equal(text(formWith(' \t\nAlex Example\u00a0 '), 'name', 'Name', 80), 'Alex Example')
  for (const form of [new FormData(), formWith(''), formWith(' \t\n ')]) {
    assert.throws(() => text(form, 'name', 'Name', 80), InputError)
    assert.equal(text(form, 'name', 'Name', 80, 0), '')
  }
})

test('accepts form text at the exact length limits and measures it after trimming', () => {
  for (const value of ['abc', 'abcde']) {
    assert.equal(text(formWith(value), 'name', 'Name', 5, 3), value)
    assert.equal(text(formWith(`  ${value}  `), 'name', 'Name', 5, 3), value)
  }
  for (const value of ['ab', '  ab  ', 'abcdef']) {
    assert.throws(() => text(formWith(value), 'name', 'Name', 5, 3), InputError)
  }
})

test('counts an emoji outside the basic multilingual plane as one character of form text', () => {
  assert.equal('🎉'.length, 2)
  assert.equal(text(formWith('abcd🎉'), 'name', 'Name', 5), 'abcd🎉')
  assert.throws(() => text(formWith('abcde🎉'), 'name', 'Name', 5), InputError)
})
