import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Login from '../app/login/page'
import Home from '../app/page'
import Privacy, { metadata as privacy } from '../app/privacy/page'
import Terms, { metadata as terms } from '../app/terms/page'
import { contactEmail, lastUpdated, legalNotice } from '../lib/legal'

// The module object itself, so the mock reaches the pages.
const headers = require('next/headers')

const count = (html: string, path: string) => html.split(`href="${path}"`).length - 1

function signedOut(t: TestContext, jar: Record<string, string> = {}) {
  t.mock.method(headers, 'cookies', async () => ({ get: (name: string) => jar[name] && { name, value: jar[name] } }))
}

test('the home page links to the privacy policy and the terms', () => {
  const html = renderToStaticMarkup(createElement(Home))
  assert.equal(count(html, '/privacy'), 1)
  assert.equal(count(html, '/terms'), 1)
})

for (const [name, query] of Object.entries({
  'signing in': {}, joining: { mode: 'join' }, 'entering the code': { mode: 'join', step: 'code' },
})) {
  test(`the sign-in page links to the privacy policy and the terms while ${name}`, async (t) => {
    signedOut(t, { pm_email: 'new@example.test' })
    const html = renderToStaticMarkup(await Login({ searchParams: Promise.resolve(query) }))
    assert.equal(count(html, '/privacy'), 1)
    assert.equal(count(html, '/terms'), 1)
  })
}

test('both pages open while signed out, have their own title and link to each other', (t) => {
  // Neither page may look for a session.
  t.mock.method(headers, 'cookies', async () => assert.fail('Expected no cookie lookup'))
  const pages = [
    { html: renderToStaticMarkup(createElement(Privacy)), other: '/terms' },
    { html: renderToStaticMarkup(createElement(Terms)), other: '/privacy' },
  ]
  for (const { html, other } of pages) {
    assert.equal(html.match(/<h1>/g)?.length, 1)
    assert.ok(html.split('<footer')[0].includes(`href="${other}"`))
    assert.ok(html.includes(lastUpdated))
    assert.ok(html.includes(contactEmail))
  }
  assert.ok(privacy.title && terms.title)
  assert.notEqual(privacy.title, terms.title)
})

test('the notice names the file and each value that is still a placeholder', () => {
  const email = 'someone@example.test'
  const date = 'January 5, 2027'
  const both = legalNotice({ contactEmail: '[contact email to be added]', lastUpdated: '[date to be added]' })
  assert.match(both!, /lib\/legal\.ts/)
  assert.match(both!, /contactEmail/)
  assert.match(both!, /lastUpdated/)
  const one = legalNotice({ contactEmail: email, lastUpdated: 'soon' })
  assert.doesNotMatch(one!, /contactEmail/)
  assert.match(one!, /lastUpdated/)
  assert.match(legalNotice({ contactEmail: '', lastUpdated: date })!, /contactEmail/)
  assert.match(legalNotice({ contactEmail: email, lastUpdated: 'February 30, 2027' })!, /lastUpdated/)
  assert.equal(legalNotice({ contactEmail: email, lastUpdated: date }), undefined)
})
