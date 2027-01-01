import { randomBytes } from 'node:crypto'
import { begin, expectPage, openPage, readCode, runSmoke, SmokeError } from './smoke.mjs'

const email = 'sam@example.test'
// The past session that setup adds for Sam and Alex.
const session = '/mock/00000000-0000-4000-8000-000000000004'
const run = randomBytes(6).toString('hex')

const note = (page) => page.getByLabel('Private feedback for your partner')
const outcome = (page) => page.getByLabel('Session outcome')
const read = async (page) => `${await outcome(page).inputValue()}: ${await note(page).inputValue()}`

async function signIn(page, app, mailpit) {
  begin('Sign in as a fictional member')
  await page.goto(new URL('/login', app).href)
  await page.getByLabel('Email').fill(email)
  const since = Date.now()
  await page.getByRole('button', { name: 'Send verification code' }).click()
  await expectPage(page, page.getByLabel('Email verification code'))
  await page.getByLabel('Email verification code').fill(await readCode(mailpit, email, since))
  await page.getByRole('button', { name: 'Verify and continue' }).click()
  await expectPage(page, page.getByRole('button', { name: 'Sign out' }))
}

async function openSession(context, app, scripts = true) {
  const page = await context.newPage()
  await page.goto(new URL(session, app).href)
  await expectPage(page, note(page))
  if (scripts) await started(page)
  return page
}

// Until React runs, a form posts like one without JavaScript.
async function started(page) {
  await page.waitForFunction(() => Object.keys(document.querySelector('textarea')).some((key) => key.startsWith('__reactProps')))
}

async function write(page, text, result = 'completed') {
  await outcome(page).selectOption(result)
  await note(page).fill(text)
}

const save = (page) => page.getByRole('button', { name: 'Save feedback' }).click()

const saved = (page) => page.getByText('Feedback saved.', { exact: true })
const refused = (page) => page.getByText('You already have different feedback saved for this session.')

// A page of its own shows what the server has.
async function expectStored(context, app, expected, problem) {
  const page = await openSession(context, app, false)
  const stored = await read(page)
  await page.close()
  if (stored !== expected) throw new SmokeError(problem)
}

async function store(context, app, text) {
  const page = await openSession(context, app)
  await write(page, text)
  await save(page)
  await saved(page).waitFor()
  await page.close()
}

// The member decides, and only then is the stored feedback replaced.
async function expectChoice(page, context, app, stored, typed) {
  await saved(page).or(refused(page)).first().waitFor()
  await expectStored(context, app, stored, 'Stored feedback was replaced without asking.')
  if (await read(page) !== typed) throw new SmokeError('The page did not keep what the member entered.')
  await save(page)
  await saved(page).waitFor()
  await expectStored(context, app, typed, 'The feedback was not saved after the member chose it.')
}

async function sameText(context, app) {
  const [first, edited] = [`First ${run}`, `Edited ${run}`]
  const page = await openSession(context, app)
  let answered
  await page.route((url) => url.pathname === session, async (route) => {
    if (route.request().method() !== 'POST' || answered) return route.continue()
    answered = (await route.fetch()).ok()
    await route.abort()
  })
  await write(page, first)
  await save(page)
  await page.getByText('We couldn’t confirm that this was saved.').waitFor()
  if (!answered) throw new SmokeError('The first save did not reach the server, so this check proves nothing.')
  await store(context, app, first)
  await write(page, edited)
  await save(page)
  await expectChoice(page, context, app, `completed: ${first}`, `completed: ${edited}`)
  await page.close()
}

// After a full page load the browser can put unsent changes back into a page that has newer feedback.
async function restoredForm(context, reader, app, scripts) {
  const kind = scripts ? 'with' : 'without'
  const [before, newer, unsent] = ['Before', 'Newer', 'Unsent'].map((text) => `${text} ${kind} ${run}`)
  await store(reader, app, before)
  const page = await openSession(context, app, scripts)
  await write(page, unsent, 'no_show')
  await page.goto(new URL('/privacy', app).href)
  await store(reader, app, newer)
  await page.goBack()
  await note(page).waitFor()
  if (scripts) await started(page)
  if (await outcome(page).inputValue() !== 'no_show') throw new SmokeError('The browser did not restore the form, so this check proves nothing.')
  await save(page)
  await expectChoice(page, reader, app, `completed: ${newer}`, `no_show: ${unsent}`)
  await page.close()
}

// The browser can also put an earlier version back that the member did not change. The page has to say so before any save.
async function olderText(context, app) {
  const [before, newer] = [`Older ${run}`, `Newest ${run}`]
  await store(context, app, before)
  const page = await openSession(context, app)
  await page.goto(new URL('/privacy', app).href)
  await store(context, app, newer)
  await page.goBack()
  await note(page).waitFor()
  await started(page)
  if (await note(page).inputValue() !== before) throw new SmokeError('The browser did not put the older text back, so this check proves nothing.')
  await expectPage(page, page.getByText('This form doesn’t match your saved feedback.'))
  await expectPage(page, page.locator('div.notice').filter({ hasText: 'Your saved feedback' }).getByText(newer, { exact: true }))
  await save(page)
  await expectChoice(page, context, app, `completed: ${newer}`, `completed: ${before}`)
  await page.close()
}

async function feedback(browser, app, mailpit) {
  const page = await openPage(browser)
  await signIn(page, app, mailpit)
  const context = page.context()
  const plain = (await openPage(browser, { javaScriptEnabled: false, storageState: await context.storageState() })).context()

  const problems = []
  for (const [name, check] of [
    ['Edit after a lost answer while another tab saved the same text', () => sameText(context, app)],
    ['Return to older text after newer feedback was saved', () => olderText(context, app)],
    ['Return to unsent changes after newer feedback was saved', () => restoredForm(context, context, app, true)],
    ['Return to unsent changes after newer feedback was saved, without JavaScript', () => restoredForm(plain, context, app, false)],
  ]) {
    begin(name)
    try {
      await check()
    } catch (error) {
      if (!(error instanceof SmokeError)) throw error
      problems.push(`${name}: ${error.message}`)
    }
  }
  begin('Check the results')
  if (problems.length) throw new SmokeError(problems.join('\n'))
}

await runSmoke(feedback, 'Sam’s feedback for the fictional past session stays in the local database.')
