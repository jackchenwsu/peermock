import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { appEnvironment, smokeSettings } from '../scripts/local-config.mjs'

const local = {
  APP_URL: 'http://127.0.0.1:3000',
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
  DATABASE_URL: 'postgresql://peermock_app:local-password@127.0.0.1:54322/postgres',
  MAILPIT_URL: 'http://127.0.0.1:54324',
}

test('local Google sign-in stays off unless the local settings turn it on', () => {
  assert.equal(appEnvironment(local).GOOGLE_SIGN_IN_ENABLED, '')
  assert.equal(appEnvironment({ ...local, GOOGLE_SIGN_IN_ENABLED: 'true' }).GOOGLE_SIGN_IN_ENABLED, 'true')
})

const lookalikes = ['127.0.0.1.example.test', '127.0.0.1@app.example.test', 'app.example.test', 'localhost.example.test', '0.0.0.0', '127.0.0.1:1@app.example.test']

test('the smoke test accepts local addresses', () => {
  assert.deepEqual(smokeSettings(local), local)
})

for (const name of Object.keys(local) as (keyof typeof local)[]) {
  test(`the smoke test refuses a nonlocal ${name}`, () => {
    const scheme = name === 'DATABASE_URL' ? 'postgresql' : 'http'
    const values = [...lookalikes.map((host) => `${scheme}://${host}/`), 'https://127.0.0.1/', '', 'not a url']
    if (name === 'DATABASE_URL') values.push(`${local.DATABASE_URL}?host=db.example.test`)
    for (const value of values) {
      assert.throws(() => smokeSettings({ ...local, [name]: value }), new RegExp(`^Error: ${name} must be a local`), value)
    }
  })
}

test('the smoke test stops before its first step and does not print the refused value', () => {
  const folder = mkdtempSync(join(tmpdir(), 'peermock-config-'))
  try {
    const settings = { ...local, DATABASE_URL: 'postgresql://user:secret-value@127.0.0.1.example.test/postgres' }
    writeFileSync(join(folder, '.env.peermock.local'), Object.entries(settings).map(([key, value]) => `${key}=${value}\n`).join(''))
    const { status, stdout, stderr } = spawnSync(process.execPath, [resolve('scripts/smoke-join.mjs')], { cwd: folder, encoding: 'utf8' })
    assert.equal(status, 1)
    assert.equal(stdout, '')
    assert.match(stderr, /DATABASE_URL must be a local/)
    assert.doesNotMatch(stderr, /secret-value|example\.test/)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
