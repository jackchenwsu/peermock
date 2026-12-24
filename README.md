# PeerMock

English | [中文](README.zh.md)

PeerMock is a peer mock interview community for software engineering candidates. Members join with an email verification code and a community invite code, then submit their LinkedIn profile and work details for admin review. Approved members can publish and book Coding, System Design, and Behavioral sessions.

Explore the [roadmap](ROADMAP.md), [ask a question](https://github.com/jackchenwsu/peermock/discussions) or [report a bug or request a feature](https://github.com/jackchenwsu/peermock/issues/new/choose).

For members: [add a PeerMock session to your calendar](docs/calendar-invites.md).

## Run locally

Use Node.js 24 and npm. Start a Docker-compatible engine, or use the Supabase CLI's experimental native runtime on supported Linux and Apple silicon Macs. No hosted accounts or production credentials are needed.

```sh
npm ci
npm run setup:local
npm run dev:local
```

Open [PeerMock locally](http://127.0.0.1:3000). Sign in as `alex@example.test` and read the code in the Mailpit inbox printed by setup. To try registration, use a new `@example.test` address and the initial local invite `peermock-local`. Run `npm run stop:local` when finished.

See [Contributing](CONTRIBUTING.md) for demo accounts, reviews, bookings and PRs. Report sensitive issues using the [security policy](SECURITY.md). PeerMock is [MIT licensed](LICENSE).

For a frontend preview only, run `npm run dev` in a fresh checkout. For a separately configured deployment, use [the environment example](.env.example) and the steps below.

## Configure and deploy

1. In a dedicated Supabase project, run the [database migrations](supabase/migrations) in filename order using the SQL Editor or your migration workflow. Set a random password for the `peermock_app` role created by the migrations, then enable login for that role. The app uses this dedicated role to access its private schema. Keep the schema out of the Supabase Data API's exposed schemas list.
2. In the Supabase project's **Connect** panel, choose the Transaction pooler. Build `DATABASE_URL` with the username `peermock_app.<project ID>` and the role password. Percent-encode special characters in the password for the URL. Download the Supabase CA certificate from **Database → Settings**, Base64-encode the PEM contents, and set the result as `DATABASE_CA_CERT`. Production connections validate the TLS certificate chain and pooler hostname. Set the public project URL and publishable key in the corresponding environment variables. See the [Supabase connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres) and [SSL certificate documentation](https://supabase.com/docs/guides/platform/ssl-enforcement).
3. Enable the Email provider and sign-ups in Supabase. Replace both the **Confirm signup** and **Magic Link** templates with the [verification-code template](supabase/templates/otp.html). Set the OTP expiry to 600 seconds and the send interval to 60 seconds. Configure Resend as Custom SMTP and use `hello@notify.peermock.com` as the sender. Booking notifications use the same sender and are configured separately with `RESEND_API_KEY` and `MAIL_FROM`. Authentication codes and booking notifications are two independent email paths. See the [email OTP guide](https://supabase.com/docs/guides/auth/auth-email-passwordless) and [custom SMTP guide](https://supabase.com/docs/guides/auth/auth-smtp).
4. In Supabase **Authentication → Users**, create and confirm the first admin's email account. Verify the admin's professional details, then create the app membership through the SQL Editor, replacing the placeholders below. Use this only for the first trusted admin.

   ```sql
   insert into peermock.members
     (id, admin, nickname, approved_at, linkedin, company, title)
   select id, true, 'Community Admin', now(), 'https://www.linkedin.com/in/your-profile', 'Your Company', 'Your Title'
   from auth.users
   where email = 'admin@example.com' and email_confirmed_at is not null;
   ```

5. Deploy the Next.js project with Vercel and connect `peermock.com`. Set `APP_URL` to `https://peermock.com`, configure a random `CRON_SECRET`, and add the remaining environment variables.
6. After the site is available, add `peermock_app_url` and `peermock_cron_secret` to Supabase Vault with the production site URL and the same secret configured in Vercel. Run the [notification scheduler](supabase/ops/schedule-notifications.sql) in the SQL Editor. Confirm in Cron history and the HTTP response that the job calls `/api/cron` every five minutes and receives HTTP 200. See the [Supabase Cron guide](https://supabase.com/docs/guides/cron).
7. Sign in as the admin with an email verification code and generate the first invite code from the Admin page. Copy and share the code with the community. For the pilot, invite 30–50 people, prepare 10–15 sessions, and track review time, booking rate, and session completion rate in the Admin page.

During development, you can trigger the notification job manually. The request must include the same secret as the local deployment configuration.

```sh
curl --fail -H "Authorization: Bearer ${PEERMOCK_LOCAL_CRON_SECRET}" http://localhost:3000/api/cron
```

## Validation

```sh
npm run typecheck
npm test
npm run build
```

Database integration tests require a disposable PostgreSQL test database. Use a Supabase test project or an empty PostgreSQL database with `anon`, `authenticated`, and `auth.users(id uuid primary key, email text)` set up. Apply all migrations, then set a password for the app role and enable its login. Set `PEERMOCK_TEST_ADMIN_URL` to the test database's admin connection and `DATABASE_URL` to the `peermock_app` connection on the same database. Tests insert data. Without `PEERMOCK_TEST_ADMIN_URL`, only the pure-function tests run.

To check joining in a real browser against the local services, run `npm_config_update_notifier=false npm run smoke:local`. It needs a one-time browser install. See [Contributing](CONTRIBUTING.md#check-joining-in-a-browser).
