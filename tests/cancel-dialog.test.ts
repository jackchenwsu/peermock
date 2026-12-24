import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createElement } from 'react'
import { CancelDialog } from '../app/community/cancel-dialog'
import { installDom, type Element } from './dom'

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
    dialog, trigger, keep, confirm, sent,
    isOpen: () => dialog.attributes.has('open'),
    open: () => flushSync(() => trigger.dispatch('click')),
    // A browser submits the form unless its submit button is disabled.
    async press() {
      if (!confirm.attributes.has('disabled')) container.all('form')[0].dispatch('submit')
      await settle()
    },
    // A browser click: detail counts clicks in one place, and is 0 for a button pressed from the keyboard.
    async click(button: Element, detail: number, timeStamp: number) {
      if (button.attributes.has('disabled')) return
      let submits = false
      flushSync(() => { submits = button.dispatch('click', { detail, timeStamp }) && button === confirm })
      if (submits) container.all('form')[0].dispatch('submit')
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

for (const hosting of [true, false]) {
  const who = hosting ? 'host' : 'guest'

  test(`the clicks that open the dialog cannot confirm or close it for a ${who}`, async (t) => {
    // Each entry is [detail, time]. The first click opens the dialog and the rest land inside it.
    const sequences = {
      double: [[1, 1000], [2, 1100]],
      triple: [[1, 1000], [2, 1400], [3, 1800]],
      'double with a long system limit': [[1, 1000], [2, 1800]],
      'uncounted double': [[1, 1000], [1, 1100]],
      'slow uncounted triple': [[1, 1000], [1, 1400], [1, 1800]],
    }
    for (const [name, [[detail, time], ...rest]] of Object.entries(sequences)) {
      await t.test(name, async (t) => {
        const { trigger, keep, confirm, click, isOpen, sent, finish } = await mount(t, hosting)
        for (const button of [confirm, keep]) {
          await click(trigger, detail, time)
          for (const [detail, time] of rest) await click(button, detail, time)
          assert.deepEqual(sent, [])
          assert.ok(isOpen())
          if (button === confirm) await click(keep, 1, 5000)
        }
        await click(confirm, 1, 2300)
        await click(confirm, 2, 2400)
        await finish()
        assert.equal(sent.length, 1)
      })
    }
  })

  test(`a ${who} can confirm from the keyboard straight after opening`, async (t) => {
    const { trigger, confirm, click, sent, finish } = await mount(t, hosting)
    await click(trigger, 0, 1000)
    await click(confirm, 0, 1100)
    await finish()
    assert.equal(sent.length, 1)
  })
}

test('holding Enter does not press the buttons again', async (t) => {
  const { trigger, keep } = await mount(t)
  for (const button of [trigger, keep]) {
    assert.equal(button.dispatch('keydown', { key: 'Enter', repeat: false }), true)
    assert.equal(button.dispatch('keydown', { key: 'Enter', repeat: true }), false)
  }
})
