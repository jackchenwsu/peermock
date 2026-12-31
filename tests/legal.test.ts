import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Login from '../app/login/page'
import Home from '../app/page'
import Privacy, { metadata as privacy } from '../app/privacy/page'
import Terms, { metadata as terms } from '../app/terms/page'

// The module object itself, so the mock reaches the pages.
const headers = require('next/headers')

const count = (html: string, path: string) => html.split(`href="${path}"`).length - 1

function signedOut(t: TestContext, jar: Record<string, string> = {}) {
  t.mock.method(headers, 'cookies', async () => ({ get: (name: string) => jar[name] && { name, value: jar[name] }, getAll: () => [] }))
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

test('both pages open while signed out with their own title, link to each other and to private reporting, and have no placeholder or email link', (t) => {
  // Neither page may look for a session.
  t.mock.method(headers, 'cookies', async () => assert.fail('Expected no cookie lookup'))
  const pages = [
    { html: renderToStaticMarkup(createElement(Privacy)), other: '/terms' },
    { html: renderToStaticMarkup(createElement(Terms)), other: '/privacy' },
  ]
  for (const { html, other } of pages) {
    assert.equal(html.match(/<h1>/g)?.length, 1)
    assert.ok(html.split('<footer')[0].includes(`href="${other}"`))
    assert.equal(count(html, 'https://github.com/jackchenwsu/peermock/security/advisories/new'), 1)
    assert.match(html, /Last updated: [A-Z][a-z]+ \d{1,2}, \d{4}</)
    assert.doesNotMatch(html, /mailto:|\[[^\]]*\]/)
  }
  assert.ok(privacy.title && terms.title)
  assert.notEqual(privacy.title, terms.title)
})
