import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { Children, cloneElement, createElement, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from 'react'
import { Pool } from 'pg'
import { cancelSlot, suspendAccount } from '../app/actions'
import Admin from '../app/admin/page'
import { CancelDialog } from '../app/cancel-dialog'
import { ConfirmDialog } from '../app/confirm-dialog'
import { installDom, type Element } from './dom'

// React checks for a DOM when it loads, so install one first.
const container = installDom()
const { flushSync } = require('react-dom') as typeof import('react-dom')
const { createRoot } = require('react-dom/client') as typeof import('react-dom/client')

// The module object itself, so the mocked cookies reach the page.
const headers = require('next/headers')

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-key',
  DATABASE_URL: 'postgresql://127.0.0.1:1/unused',
})

type Props = ComponentProps<typeof CancelDialog>

function dialogs(node: ReactNode): ReactElement<{ action: unknown }>[] {
  return Children.toArray(node).flatMap((child) => !isValidElement<{ action: unknown; children?: ReactNode }>(child) ? []
    : child.type === CancelDialog || child.type === ConfirmDialog ? [child] : dialogs(child.props.children))
}

// The dialogs as the admin page sets them up for one open report and one upcoming session.
async function adminDialogs(t: TestContext) {
  const actor = { id: '00000000-0000-4000-8000-000000000001', email: 'admin@example.test' }
  const session = { access_token: 'test', refresh_token: 'test', expires_at: Date.now() / 1000 + 3600, user: actor }
  const cookie = { name: 'sb-127-auth-token', value: JSON.stringify(session) }
  t.mock.method(headers, 'cookies', async () => ({ get: () => undefined, getAll: () => [cookie] }))
  t.mock.method(globalThis, 'fetch', async () => Response.json(actor))
  t.mock.method(Pool.prototype, 'query', async (sql: string) => {
    if (sql.includes('from peermock.members where id=$1')) return { rows: [{ ...actor, admin: true, approved_at: new Date() }] }
    if (sql.includes('as pending')) return { rows: [{}] }
    if (sql.includes('from peermock.reports')) return { rows: [{ id: 'report', subject_id: 'sam', subject_version: '7', reporter: 'Alex', subject: 'Sam', reason: 'No link.', created_at: new Date(), total: 1, page: 1 }] }
    if (!sql.includes('from peermock.slots')) return { rows: [] }
    return { rows: [{ id: 'slot', kind: 'Coding', nickname: 'Alex', starts_at: new Date('2030-01-16T12:00:00.000Z') }] }
  })
  // The page renders on the server. With a window, the auth client opens a channel that keeps the test running.
  const { window } = globalThis
  Reflect.deleteProperty(globalThis, 'window')
  const found = dialogs(await Admin({ searchParams: Promise.resolve({}) }).finally(() => { globalThis.window = window }))
  assert.deepEqual(found.map(({ props }) => props.action), [suspendAccount, cancelSlot])
  return found
}

const suspendDialog = async (t: TestContext) => (await adminDialogs(t))[0] as ReactElement<ComponentProps<typeof ConfirmDialog>>
const adminProps = async (t: TestContext) => (await adminDialogs(t))[1] as ReactElement<Props>

// React finishes effects and form actions over a few turns of the event loop.
async function settle() {
  for (let turn = 0; turn < 10; turn++) await new Promise((resolve) => setImmediate(resolve))
}

const member = (hosting: boolean) => createElement(CancelDialog,
  { action: cancelSlot, id: 'slot', booking: 'booking', partner: 'Sam', kind: 'Coding', iso: '2030-01-16T12:00:00.000Z', hosting })

async function mount(t: TestContext, shown: ReactElement<Props> | ReactElement<ComponentProps<typeof ConfirmDialog>> = member(false)) {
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
  flushSync(() => root.render(cloneElement(shown as ReactElement<{ action: Props['action'] }>, {
    action: (form) => {
      sent.push([...form])
      return new Promise<void>((resolve) => { answer = resolve })
    },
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
  const { open, isOpen, press, finish, dialog, keep, confirm, sent } = await mount(t, member(true))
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

test('the admin page names the host, type and local time and submits its original values once', async (t) => {
  const { open, isOpen, press, finish, keep, confirm, dialog, sent } = await mount(t, await adminProps(t))
  assert.equal(dialog.all('h2')[0].text, 'Remove this session?')
  assert.equal(dialog.all('p')[0].text, 'Alex’s Coding session on Wed, Jan 16, 2030, 04:00 PST will be removed. '
    + 'If someone has booked it, their booking will also be canceled, and we’ll email both them and the host.')
  assert.deepEqual([keep.text, confirm.text], ['Keep session', 'Remove session'])
  open()
  flushSync(() => keep.dispatch('click'))
  assert.ok(!isOpen())
  open()
  assert.equal(dialog.attributes.get('closedby'), 'closerequest')
  assert.equal(dialog.dispatch('cancel'), true)
  await settle()
  assert.deepEqual(sent, [])
  await press()
  await press()
  await finish()
  assert.deepEqual(sent, [[['id', 'slot'], ['admin', 'true']]])
})

test('suspending asks first, says what will be canceled and submits once', async (t) => {
  const { trigger, open, isOpen, press, finish, keep, confirm, dialog, sent } = await mount(t, await suspendDialog(t))
  assert.equal(dialog.all('h2')[0].text, 'Suspend this account?')
  assert.equal(dialog.all('p')[0].text, 'Sam won’t be able to use member pages. Their upcoming sessions and bookings will be canceled, '
    + 'and we’ll email both partners about each canceled booking. You can restore their access later, but what was canceled stays canceled.')
  assert.deepEqual([trigger.text, keep.text, confirm.text], ['Suspend reported account', 'Keep account active', 'Suspend account'])
  // Without scripts the button must do nothing, rather than suspend unconfirmed.
  assert.equal(trigger.attributes.get('type'), 'button')
  open()
  flushSync(() => keep.dispatch('click'))
  assert.ok(!isOpen())
  assert.deepEqual(sent, [])
  open()
  await press()
  assert.ok(dialog.text.includes('Suspending account…'))
  await press()
  await finish()
  assert.deepEqual(sent, [[['subject', 'sam'], ['report', 'report'], ['version', '7'], ['page', '1'], ['suspended', '1']]])
})

for (const [who, props] of [
  ['host', async () => member(true)], ['guest', async () => member(false)], ['admin', adminProps], ['suspending', suspendDialog],
] as [string, (t: TestContext) => Promise<ReturnType<typeof member>>][]) {
  test(`the clicks that open the dialog cannot confirm or close it: ${who}`, async (t) => {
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
        const { trigger, keep, confirm, click, isOpen, sent, finish } = await mount(t, await props(t))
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

  test(`the keyboard can confirm straight after opening: ${who}`, async (t) => {
    const { trigger, confirm, click, sent, finish } = await mount(t, await props(t))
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
