import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createElement } from 'react'
import { CancelDialog } from '../app/community/cancel-dialog'
import { installDom } from './dom'

// React checks for a DOM when it loads, so install one first.
const container = installDom()
const { flushSync } = require('react-dom') as typeof import('react-dom')
const { createRoot } = require('react-dom/client') as typeof import('react-dom/client')

// React finishes effects and form actions over a few turns of the event loop.
async function settle() {
  for (let turn = 0; turn < 10; turn++) await new Promise((resolve) => setImmediate(resolve))
}

async function mount(t: TestContext, hosting = false) {
  const zone = process.env.TZ
  process.env.TZ = 'America/Los_Angeles'
  const sent: [string, FormDataEntryValue][][] = []
  let answer = () => {}
  const root = createRoot(container as never)
  t.after(() => {
    flushSync(() => root.unmount())
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  })
  flushSync(() => root.render(createElement(CancelDialog, {
    action: (form) => {
      sent.push([...form])
      return new Promise<void>((resolve) => { answer = resolve })
    },
    id: 'slot', booking: 'booking', partner: 'Sam', kind: 'Coding', iso: '2030-01-16T12:00:00.000Z', hosting,
  })))
  const [trigger, keep, confirm] = container.all('button')
  const [dialog] = container.all('dialog')
  await settle()
  return {
    dialog, keep, confirm, sent,
    isOpen: () => dialog.attributes.has('open'),
    open: () => flushSync(() => trigger.dispatch('click')),
    // A browser submits the form unless its submit button is disabled.
    async press() {
      if (!confirm.attributes.has('disabled')) container.all('form')[0].dispatch('submit')
      await settle()
    },
    async finish() {
      answer()
      await settle()
    },
  }
}

test('the dialog names the session in the local time zone', async (t) => {
  assert.ok((await mount(t)).dialog.text.includes('Sam’s Coding session on Wed, Jan 16, 2030, 04:00 PST will be canceled'))
})

test('opening, keeping and dismissing submit nothing', async (t) => {
  const { open, isOpen, keep, dialog, sent } = await mount(t)
  assert.ok(!isOpen())
  open()
  assert.ok(isOpen())
  flushSync(() => keep.dispatch('click'))
  assert.ok(!isOpen())
  open()
  // What a browser does on Escape: a cancel event, then closing unless it was prevented.
  assert.equal(dialog.attributes.get('closedby'), 'closerequest')
  assert.equal(dialog.dispatch('cancel'), true)
  await settle()
  assert.deepEqual(sent, [])
})

test('confirming submits the original values once and holds the dialog until the answer', async (t) => {
  const { open, isOpen, press, finish, dialog, keep, confirm, sent } = await mount(t, true)
  open()
  await press()
  await press()
  assert.deepEqual(sent, [[['id', 'slot'], ['booking', 'booking']]])
  assert.ok(confirm.attributes.has('disabled') && keep.attributes.has('disabled'))
  assert.ok(dialog.text.includes('Removing session…'))
  assert.equal(dialog.attributes.get('closedby'), 'none')
  assert.equal(dialog.dispatch('cancel'), false, 'Escape is refused while pending')
  assert.ok(isOpen())
  await finish()
  assert.ok(!isOpen())
  assert.ok(!confirm.attributes.has('disabled'))
  assert.equal(sent.length, 1)
})
