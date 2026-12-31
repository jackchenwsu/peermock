import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { LocalTime, PublishForm } from '../app/local-time'
import { installDom } from './dom'

// React checks for a DOM when it loads, so install one first.
const container = installDom()
const { flushSync } = require('react-dom') as typeof import('react-dom')
const { createRoot } = require('react-dom/client') as typeof import('react-dom/client')

const iso = '2027-01-05T05:10:00.000Z'

// Node joins a date and a time with a comma. WebKit writes "Tue, Jan 5, 2027 at 05:10 UTC" for the same options.
function formatLikeWebKit(t: TestContext) {
  const { prototype } = Intl.DateTimeFormat
  const original = prototype.formatToParts
  function parts(this: Intl.DateTimeFormat, date?: Date | number) {
    const all = original.call(this, date)
    const hour = all.findIndex(({ type }) => type === 'hour')
    return all.map((part, index) => index === hour - 1 ? { ...part, value: ' at ' } : part)
  }
  t.mock.method(prototype, 'formatToParts', parts)
  t.mock.getter(prototype, 'format', function (this: Intl.DateTimeFormat) {
    return (date?: Date | number) => parts.call(this, date).map(({ value }) => value).join('')
  })
  const sample = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })
  assert.match(sample.format(new Date(iso)), /2027 at 5:10/)
}

function mount(t: TestContext, zone: string, element: React.ReactElement) {
  const previous = process.env.TZ
  process.env.TZ = zone
  const root = createRoot(container as never)
  t.after(() => {
    flushSync(() => root.unmount())
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  })
  flushSync(() => root.render(element))
}

test('WebKit first renders the same text as the server', (t) => {
  const date = createElement(LocalTime, { iso })
  const server = renderToStaticMarkup(date)
  assert.equal(server, `<time dateTime="${iso}">Tue, Jan 5, 2027, 05:10 UTC</time>`)
  formatLikeWebKit(t)
  assert.equal(renderToStaticMarkup(date), server)
})

for (const [zone, expected, end] of [
  ['America/Los_Angeles', 'Mon, Jan 4, 2027, 21:10 PST', 'Ends Wed, Jan 6, 2027, 00:30 PST'],
  ['Asia/Tokyo', 'Tue, Jan 5, 2027, 14:10 GMT+9', 'Ends Wed, Jan 6, 2027, 00:30 GMT+9'],
]) {
  test(`${zone}: WebKit shows dates in the member’s time zone, worded as in other browsers`, async (t) => {
    formatLikeWebKit(t)
    mount(t, zone, createElement('div', null, createElement(LocalTime, { iso }), createElement(PublishForm, { member: 'alex' })))
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(container.all('time')[0].text, expected)
    const input = container.all('input').find(({ name }) => name === 'localStartsAt.alex')!
    input.value = '2027-01-05T23:30'
    flushSync(() => input.dispatch('input'))
    assert.equal(container.all('p').find(({ attributes }) => attributes.get('role') === 'status')!.text, end)
  })
}
