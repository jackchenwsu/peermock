# Contributing to PeerMock

For a small fix, open a focused pull request. For a change to registration, privacy or booking rules, describe the proposed behavior in an issue first. Use fictional examples. Follow [SECURITY.md](SECURITY.md) for private reports.

## Start a local community

Install Node.js 24 and npm. Use a running Docker-compatible engine or the [Supabase native runtime](https://supabase.com/docs/guides/local-development/docker-and-native-runtimes) on a supported host. The pinned CLI uses the experimental local stack and selects an available runtime on first use.

```sh
npm ci
npm run setup:local
npm run dev:local
```

The first run downloads services and applies migrations. Open the local URL printed by Next.js. Keep the Mailpit URL printed by setup handy. It can change between installations. Only run this stack on a trusted development machine. Anyone with access to its inbox can sign in to local accounts.

| Local account | What to try |
| --- | --- |
| `alex@example.test` | Book Sam’s System Design session or review the past session under My sessions. |
| `sam@example.test` | Book Alex’s Coding session or exchange feedback with Alex. |
| `admin@example.test` | Visit Admin to review applications and manage the local invite. |

To check onboarding, join with an unused address such as `new@example.test` and the initial code `peermock-local`. Read the OTP in Mailpit. Submit fictional work details and a unique profile URL such as `https://www.linkedin.com/in/peermock-demo-new`. In another browser profile, sign in as the local admin and approve the application. Refresh the applicant’s page to browse sessions. Demo meeting links use reserved test domains.

Setup writes only local app credentials and the Mailpit address to the ignored `.env.peermock.local` file. Use `npm run dev:local` to load it. This command overrides the app's database and authentication settings and disables external notification delivery. Mailpit receives authentication codes. The notification tests simulate Resend separately.

Local sign-in uses the email code and needs no Google account. To see the Google button, add `GOOGLE_SIGN_IN_ENABLED=true` to `.env.peermock.local` and restart `npm run dev:local`. Without a Google provider, choosing it returns to the sign-in page with a message. Setup rewrites this file, so add the line again after running it. To complete a real sign-in, use your own Google test client with the authorized redirect URI `<NEXT_PUBLIC_SUPABASE_URL>/auth/v1/callback`, and add this inside `auth` in `supabase/config.jsonc` before running setup. Export both values in your shell and do not commit this change.

```jsonc
"external": {
  "google": { "enabled": true, "client_id": "env(PEERMOCK_GOOGLE_CLIENT_ID)", "secret": "env(PEERMOCK_GOOGLE_SECRET)" }
}
```

Stop Next.js with Ctrl+C, then use `npm run stop:local` to stop Supabase and keep its data. To resume, run setup again before starting Next.js. Setup refreshes the local database password and applies pending migrations. It preserves existing demo rows and rotated invites. If demo sessions have expired, publish a new session.

### Check joining in a browser

`npm run smoke:local` joins the local community in a real browser. It enters the invite code, reads the verification code from Mailpit, submits a fictional profile and checks the pending review page. It needs macOS, Linux or WSL. It is separate from `npm test` and CI does not run it.

Install the test browser once, and again after a Playwright update. It goes into Playwright's own cache and leaves your usual browser alone. On Linux, Playwright may list extra system libraries to install.

```sh
npx playwright install chromium
```

Start the local services, then run the test:

```sh
npm run setup:local
npm_config_update_notifier=false npm run smoke:local
```

The `npm_config_update_notifier=false` prefix stops npm from contacting its registry to check for updates before the test starts.

Stop `npm run dev:local` first. The test needs port 3000 and starts its own Next.js server, so it never uses an app that is already running. It stops that server and the browser when it ends, fails or receives Ctrl+C. Supabase keeps running until you use `npm run stop:local`.

The test refuses to start unless the app, authentication, database and Mailpit addresses all use `127.0.0.1`. It fails if the page tries to reach another host. If it reports a missing `MAILPIT_URL`, run setup again.

If you rotated the local invite, sign in as `admin@example.test`, generate a code on the Admin page and pass it to the test:

```sh
npm_config_update_notifier=false PEERMOCK_LOCAL_INVITE='your-local-code' npm run smoke:local
```

Each run uses a new address and profile URL, so you can repeat it without a reset. It leaves a fictional account with a pending application in the local database, its email in Mailpit, and any entries the local services log. The test prints only its own step names and error messages, and saves no screenshots, video or traces. It hides the details of unexpected errors because they can contain codes or profile values. To investigate one, repeat the steps by hand with `npm run dev:local`.

### Check saving feedback in a browser

`npm run smoke:feedback` checks in a real browser that feedback is never replaced without asking. It covers a save whose answer is lost while another tab saves the same text, older text that the browser puts back after newer feedback was saved, which the page has to point out before any save, and unsent changes that it puts back, with and without JavaScript. Install the browser, start the local services and stop `npm run dev:local` as for the check above. The same limits apply, and CI does not run it either.

```sh
npm_config_update_notifier=false npm run smoke:feedback
```

Each run signs in as `sam@example.test` with a code from Mailpit, and changes Sam’s feedback for the fictional past session in the local database.

## Submit a change

1. Fork the repository if available, or use a feature branch if you already have write access. Start from the latest `main`.
2. Keep the change small. Include a new migration for schema changes and describe how existing deployments should upgrade.
3. Run `npm run typecheck`, `npm test` and `npm run build`. Without a test database the integration suite skips. CI runs it on a fresh PostgreSQL instance using the real migrations and a minimal Auth schema. Never point the tests at a shared or seeded database. If you change how people join, also run the [browser check for joining](#check-joining-in-a-browser). If you change the forms on the session page, run the [one for feedback](#check-saving-feedback-in-a-browser).
4. Open a PR against `main`. Explain the user impact, how you checked it and any remaining gaps. Use synthetic data in screenshots. Wait for CI and maintainer review.

Only maintainers release the official service. Before a release, they follow the [local release checklist](docs/release-checklist.md). PRs need no deployment credentials. Contributions are covered by the [MIT license](LICENSE).
