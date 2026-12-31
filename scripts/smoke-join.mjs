import { randomBytes } from 'node:crypto'
import { begin, expectPage, openPage, readCode, runSmoke } from './smoke.mjs'

async function join(browser, app, mailpit) {
  const page = await openPage(browser)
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

await runSmoke(join, 'The fictional account stays in the local database.')
