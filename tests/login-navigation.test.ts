import assert from 'node:assert/strict'
import test from 'node:test'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import Login from '../app/login/page'
import { loginDone, loginErrors } from '../lib/login-messages'
import { installDom } from './dom'

// The module object itself, so the mocked cookies reach the page.
const headers = require('next/headers')

for (const mode of ['join', 'login'] as const) {
  test(`${mode}: text typed on one step does not carry over to the other`, async (t) => {
    t.mock.method(headers, 'cookies', async () => ({ get: () => ({ name: 'pm_email', value: 'new@example.test' }), getAll: () => [] }))
    const container = installDom()
    const root = createRoot(container as never)
    t.after(() => root.unmount())

    // Render into the same root, as client navigation does, so React decides which inputs to reuse.
    async function navigate(query: Record<string, string>) {
      const page = await Login({ searchParams: Promise.resolve(query) })
      flushSync(() => root.render(page))
      return container.all('input').filter((input) => input.name !== 'mode')
    }
    const values = (inputs: { name: string; value: string }[]) => inputs.map(({ name, value }) => [name, value])
    const start = { mode }
    const empty = mode === 'join' ? [['email', ''], ['invite', '']] : [['email', '']]

    for (const outcome of [{}, { done: loginDone.resent }, { error: loginErrors.codeInvalid }] as Record<string, string>[]) {
      const verification = await navigate({ mode, step: 'code', ...outcome })
      assert.deepEqual(values(verification), [['code', '']])
      verification[0].value = '123456'
      const form = await navigate(start)
      assert.deepEqual(values(form), empty)
      for (const input of form) input.value = 'typed'
    }
  })
}
