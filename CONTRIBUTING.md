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

Setup writes only local app credentials to the ignored `.env.peermock.local` file. Use `npm run dev:local` to load it. This command overrides the app's database and authentication settings and disables external notification delivery. Mailpit receives authentication codes. The notification tests simulate Resend separately.

Stop Next.js with Ctrl+C, then use `npm run stop:local` to stop Supabase and keep its data. To resume, run setup again before starting Next.js. Setup refreshes the local database password and applies pending migrations. It preserves existing demo rows and rotated invites. If demo sessions have expired, publish a new session.

## Submit a change

1. Fork the repository if available, or use a feature branch if you already have write access. Start from the latest `main`.
2. Keep the change small. Include a new migration for schema changes and describe how existing deployments should upgrade.
3. Run `npm run typecheck`, `npm test` and `npm run build`. Without a test database the integration suite skips. CI runs it on a fresh PostgreSQL instance using the real migrations and a minimal Auth schema. Never point the tests at a shared or seeded database.
4. Open a PR against `main`. Explain the user impact, how you checked it and any remaining gaps. Use synthetic data in screenshots. Wait for CI and maintainer review.

Only maintainers release the official service. PRs need no deployment credentials. Contributions are covered by the [MIT license](LICENSE).
