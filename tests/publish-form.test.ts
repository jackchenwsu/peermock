import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PublishForm } from '../app/local-time'
import { localStart } from '../lib/domain'
import { installDom } from './dom'

// React checks for a DOM when it loads, so install one first.
const container = installDom()
const { flushSync } = require('react-dom') as typeof import('react-dom')
const { createRoot } = require('react-dom/client') as typeof import('react-dom/client')

const member = '00000000-0000-4000-8000-000000000001'

function mount(t: TestContext, zone: string) {
  const previous = process.env.TZ
  process.env.TZ = zone
  const root = createRoot(container as never)
  t.after(() => {
    flushSync(() => root.unmount())
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  })
  flushSync(() => root.render(createElement(PublishForm, { member })))
  const input = container.all('input').find(({ name }) => name === `localStartsAt.${member}`)!
  const preview = () => container.all('p').map(({ text }) => text).join('')
  return {
    preview,
    choose(value: string) {
      input.value = value
      flushSync(() => input.dispatch('input'))
      return preview()
    },
  }
}

for (const [zone, cases] of Object.entries({
  'America/Los_Angeles': [
    ['ordinary afternoon', '2026-07-15T14:30', '2026-07-15T21:30:00.000Z', 'Ends 15:30 PDT'],
    ['ends at midnight', '2026-07-15T23:00', '2026-07-16T06:00:00.000Z', 'Ends Thu, Jul 16, 2026, 00:00 PDT'],
    ['crosses midnight', '2026-07-15T23:30', '2026-07-16T06:30:00.000Z', 'Ends Thu, Jul 16, 2026, 00:30 PDT'],
    ['crosses into a new year', '2026-12-31T23:30', '2027-01-01T07:30:00.000Z', 'Ends Fri, Jan 1, 2027, 00:30 PST'],
    ['UTC date changes but the local date does not', '2026-07-15T16:30', '2026-07-15T23:30:00.000Z', 'Ends 17:30 PDT'],
    ['daylight saving starts', '2026-03-08T01:30', '2026-03-08T09:30:00.000Z', 'Ends 03:30 PDT'],
    ['daylight saving ends', '2026-11-01T01:30', '2026-11-01T08:30:00.000Z', 'Ends 01:30 PST'],
  ],
  'Asia/Shanghai': [
    ['ordinary afternoon', '2026-07-15T14:30', '2026-07-15T06:30:00.000Z', 'Ends 15:30 GMT+8'],
    ['crosses midnight', '2026-07-15T23:30', '2026-07-15T15:30:00.000Z', 'Ends Thu, Jul 16, 2026, 00:30 GMT+8'],
    ['UTC date changes but the local date does not', '2026-07-16T07:30', '2026-07-15T23:30:00.000Z', 'Ends 08:30 GMT+8'],
  ],
})) {
  test(`${zone}: previews the end 60 minutes after the submitted start`, (t) => {
    const { choose } = mount(t, zone)
    for (const [name, value, start, expected] of cases) {
      assert.equal(localStart(value), start, name)
      assert.equal(choose(value), expected, name)
    }
  })
}

test('shows no preview before a start is chosen, or once it is empty, invalid or skipped', (t) => {
  assert.ok(!renderToStaticMarkup(createElement(PublishForm, { member })).includes('Ends'))
  const { preview, choose } = mount(t, 'America/Los_Angeles')
  assert.equal(preview(), '')
  for (const value of ['', 'not a date', '2026-02-30T14:30', '2026-03-08T02:30']) {
    assert.equal(choose('2026-07-15T14:30'), 'Ends 15:30 PDT')
    assert.equal(choose(value), '', value)
  }
})
