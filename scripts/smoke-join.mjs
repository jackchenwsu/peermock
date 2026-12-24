import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { rmSync } from 'node:fs'
import { connect } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { appEnvironment, isLocal, readLocalEnv, smokeSettings } from './local-config.mjs'

// Only messages written in this file are printed. Playwright errors quote typed values and page content.
class SmokeError extends Error {}

const timeout = 60_000
const nonlocal = new Set()
let step = 'Check the local settings'
let server
let serverReady = false
let serverStopped = false
let launch
let stopping

function begin(name) {
  if (stopping) throw new SmokeError('The test is stopping.')
  step = name
  console.log('-', name)
}

function report(error) {
  console.error('\nSmoke test failed:', step)
  if (error instanceof SmokeError) {
    console.error(error.message)
  } else {
    const line = /smoke-join\.mjs:(\d+)/.exec(error?.stack ?? '')?.[1]
    console.error(`${error?.name === 'TimeoutError' ? 'Timed out' : 'Unexpected error'} at scripts/smoke-join.mjs:${line ?? '?'}. Details are hidden because they can contain codes or profile values.`)
  }
  if (serverStopped && !stopping) console.error('The Next.js server stopped before the test finished.')
  if (nonlocal.size) console.error('The browser tried to reach nonlocal hosts:', [...nonlocal].join(', '))
}

function groupAlive() {
  try {
    process.kill(-server.pid, 0)
    return true
  } catch {
    return false
  }
}

async function stopServer() {
  if (!server?.pid) return
  for (const signal of ['SIGTERM', 'SIGKILL']) {
    if (!groupAlive()) break
    try { process.kill(-server.pid, signal) } catch {}
    for (let wait = 0; wait < 50 && groupAlive(); wait++) await sleep(100)
  }
  // Next.js copies console output here, and a server error can quote submitted values. Until it is ready, the file can belong to another server.
  if (serverReady) rmSync('.next/dev/logs/next-development.log', { force: true })
}

function cleanup() {
  return stopping ??= (async () => {
    const browser = await launch?.catch(() => undefined)
    await browser?.close().catch(() => undefined)
    await stopServer()
  })()
}

async function finish(code, error) {
  if (error) report(error)
  await cleanup()
  process.exit(code)
}

function portTaken({ hostname, port }) {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: hostname, port: Number(port || 80) })
    socket.once('connect', () => { socket.destroy(); resolve(true) })
    socket.once('error', (error) => error.code === 'ECONNREFUSED' ? resolve(false) : reject(error))
  })
}

async function requireService(url, headers) {
  const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(10_000) }).catch(() => undefined)
  if (!response?.ok) throw new SmokeError('The local Supabase stack is not responding. Run npm run setup:local, then try again.')
}

async function startServer(settings, app) {
  let output = ''
  // Its own process group lets cleanup stop every Next.js worker, and keeps Ctrl+C for this script to handle.
  server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--hostname', app.hostname, '--port', app.port || '80'], {
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      ...appEnvironment(settings),
      APP_URL: app.origin,
      NEXT_TELEMETRY_DISABLED: '1',
      // Next.js asks this registry for newer versions. Nothing can answer on the blocked port 9.
      npm_config_registry: 'http://127.0.0.1:9/',
    },
  })
  const exited = new Promise((resolve) => {
    server.once('error', resolve)
    server.once('close', resolve)
  }).then(() => { serverStopped = true; return false })
  const listening = new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeout)
    const settle = (value) => { clearTimeout(timer); resolve(value) }
    // Later output can quote submitted values in action arguments and errors, so keep nothing after startup.
    const collect = (chunk) => {
      if (output === undefined) return
      output += chunk
      if (/Ready in/.test(output)) settle(true)
    }
    server.stdout.on('data', collect)
    server.stderr.on('data', collect)
    void exited.then(settle)
  })
  // Next.js prints Ready before it checks for another server in this folder, but answers only after that check.
  const answers = async () => {
    const response = await fetch(new URL('/login?mode=join', app), { redirect: 'error', signal: AbortSignal.timeout(timeout) }).catch(() => undefined)
    if (response) await response.body?.cancel()
    return response ? response.ok : Promise.race([exited, sleep(5_000, false)])
  }
  const ready = await listening && await Promise.race([answers(), exited])
  const startup = output
  output = undefined
  serverReady = ready
  if (!ready) throw new SmokeError(`The Next.js server did not start.\n${startup.trim()}`)
}

async function readCode(mailpit, email) {
  const search = new URL('/api/v1/search', mailpit)
  search.searchParams.set('query', `to:"${email}"`)
  const get = async (url) => (await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10_000) })).json()
  for (let attempt = 0; attempt < 60; attempt++) {
    const { messages } = await get(search)
    const message = messages.find(({ To }) => To.length === 1 && To[0].Address === email)
    if (message) {
      const { Text } = await get(new URL(`/api/v1/message/${message.ID}`, mailpit))
      const code = /^\W*(\d{6,10})\W*$/m.exec(Text)?.[1]
      if (!code) throw new SmokeError('The local email does not contain a verification code.')
      return code
    }
    await sleep(500)
  }
  throw new SmokeError('No verification email reached the local Mailpit inbox. Run npm run setup:local to refresh its address, then try again.')
}

async function openPage(browser) {
  const context = await browser.newContext({ serviceWorkers: 'block' })
  context.setDefaultTimeout(timeout)
  const refused = (url) => /^(https?|wss?):$/.test(url.protocol) && !isLocal(url)
  // Routes skip redirects, which the request event still reports and the resolver rule in launch still blocks.
  context.on('request', (request) => {
    const url = new URL(request.url())
    if (refused(url)) nonlocal.add(url.hostname)
  })
  await context.route(refused, (route) => route.abort())
  await context.routeWebSocket(refused, (socket) => {
    nonlocal.add(new URL(socket.url()).hostname)
    return socket.close()
  })
  return context.newPage()
}

async function expectPage(page, expected) {
  const alert = page.locator('.notice.error')
  await expected.or(alert).first().waitFor()
  if (await alert.count()) {
    const message = await alert.first().textContent()
    if (message.startsWith('That invite code is invalid')) {
      throw new SmokeError('The app rejected the invite code, which usually means the local invite was rotated. Sign in locally as admin@example.test, generate a code on the Admin page,\nthen pass it to this test in the PEERMOCK_LOCAL_INVITE environment variable.')
    }
    if (message.startsWith('We couldn’t send a verification code')) {
      throw new SmokeError('The local auth service did not send a code. It limits how many emails it sends each hour. Wait, then try again.')
    }
    throw new SmokeError('The page shows an error message.')
  }
  if (nonlocal.size) throw new SmokeError('The page must only use local addresses.')
}

async function join(page, app, mailpit) {
  const run = randomBytes(6).toString('hex')
  const email = `smoke-${run}@example.test`
  const profile = {
    nickname: `Smoke ${run}`,
    linkedin: `https://www.linkedin.com/in/peermock-smoke-${run}`,
    company: `Example Labs ${run}`,
    title: `Engineer ${run}`,
  }

  begin('Request a verification code')
  await page.goto(new URL('/login?mode=join', app).href)
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Community invite code').fill(process.env.PEERMOCK_LOCAL_INVITE || 'peermock-local')
  await page.getByRole('button', { name: 'Send verification code' }).click()
  await expectPage(page, page.getByRole('heading', { name: 'Verify your email' }))

  begin('Read the code from Mailpit')
  const code = await readCode(mailpit, email)

  begin('Enter the code')
  await page.getByLabel('Email verification code').fill(code)
  await page.getByRole('button', { name: 'Verify and continue' }).click()
  await expectPage(page, page.getByRole('heading', { name: 'Professional profile review' }))

  begin('Submit a fictional profile')
  await page.getByLabel('Community name').fill(profile.nickname)
  await page.getByLabel('LinkedIn profile').fill(profile.linkedin)
  await page.getByLabel('Company').fill(profile.company)
  await page.getByLabel('Job title').fill(profile.title)
  await page.getByRole('button', { name: 'Submit for review' }).click()

  begin('See the pending review page')
  await expectPage(page, page.getByText('Your profile is under review.'))
  const summary = page.locator('dl.summary')
  for (const value of [profile.nickname, profile.linkedin, `${profile.company} · ${profile.title}`]) {
    await summary.getByText(value, { exact: true }).waitFor()
  }
}

async function main() {
  let settings
  try {
    settings = smokeSettings(readLocalEnv())
  } catch (error) {
    throw new SmokeError(error.message)
  }
  const app = new URL(settings.APP_URL)

  begin('Check the port and the local stack')
  if (await portTaken(app)) {
    throw new SmokeError(`Port ${app.port} is already in use. Stop the app that uses it, such as npm run dev:local, then try again.\nThis test only uses a server it starts itself.`)
  }
  await requireService(new URL('/livez', settings.MAILPIT_URL))
  await requireService(new URL('/auth/v1/health', settings.NEXT_PUBLIC_SUPABASE_URL), { apikey: settings.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY })

  begin('Start the browser')
  // Playwright debug output includes typed values. It reads these when it loads.
  for (const name of ['DEBUG', 'DEBUG_FILE', 'PWDEBUG', 'PWDEBUGIMPL']) delete process.env[name]
  const { chromium } = await import('playwright')
  if (stopping) return
  launch = chromium.launch({
    args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
    handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
  })
  const browser = await launch.catch((error) => {
    if (/Executable doesn't exist/.test(error.message)) {
      throw new SmokeError('The Playwright browser is not installed. Run npx playwright install chromium.')
    }
    throw error
  })

  begin('Start Next.js with the local settings')
  await startServer(settings, app)
  await join(await openPage(browser), app, settings.MAILPIT_URL)
  if (nonlocal.size) throw new SmokeError('The page must only use local addresses.')
}

for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
  process.on(signal, () => {
    if (stopping) return
    console.error('\nStopping the smoke test.')
    void finish(code)
  })
}
process.on('uncaughtException', (error) => { if (!stopping) void finish(1, error) })

try {
  await main()
  if (!stopping) {
    await cleanup()
    console.log('\nSmoke test passed. The fictional account stays in the local database.')
  }
} catch (error) {
  // After Ctrl+C the open steps fail because their browser is gone.
  if (!stopping) await finish(1, error)
}
