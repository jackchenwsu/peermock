import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Frame } from '../app/ui'

for (const signedIn of [false, true]) {
  test(`${signedIn ? 'signed in' : 'signed out'}: every framed page links to public feedback`, () => {
    const html = renderToStaticMarkup(createElement(Frame, { signedIn: signedIn ? 'member' : undefined, member: signedIn, children: 'Page' }))
    const [, attributes] = html.match(/<a ([^>]*)>Send feedback<\/a>/) ?? assert.fail('Expected a Send feedback link')
    const attribute = (name: string) => attributes.match(new RegExp(`(?:^| )${name}="([^"]*)"`))?.[1]
    assert.equal(attribute('href'), 'https://github.com/jackchenwsu/peermock/discussions')
    assert.equal(attribute('target'), '_blank')
    assert.equal(attribute('rel'), 'noreferrer')
    const note = html.match(new RegExp(`<p id="${attribute('aria-describedby')}"[^>]*>([^<]*)</p>`))?.[1]
    assert.equal(note, 'Public on GitHub, and you’ll need an account. Don’t include private details.')
  })
}
