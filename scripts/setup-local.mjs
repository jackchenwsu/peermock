import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { Client } from 'pg'
import { localAddress } from './local-config.mjs'

function supabase(...args) {
  return execFileSync(process.execPath, ['node_modules/supabase/dist/supabase.js', ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
  })
}

console.log('Starting local Supabase. The first run downloads the local services.')
supabase('start', '--exclude', 'realtime,storage,functions,studio,analytics,pooler', '--eager')
supabase('migration', 'up')
const local = JSON.parse(supabase('status', '--env', '--output-format', 'json'))
const database = localAddress('DATABASE_URL', local.DB_URL)
localAddress('NEXT_PUBLIC_SUPABASE_URL', local.API_URL)
localAddress('MAILPIT_URL', local.MAILPIT_URL)

const admin = createClient(local.API_URL, local.SECRET_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
})
const db = new Client({ connectionString: database.href })
const invite = 'peermock-local'
const digest = createHash('sha256').update(invite).digest('hex')
const password = randomBytes(24).toString('hex')

async function account(name) {
  const email = name + '@example.test'
  const { rows } = await db.query('select id from auth.users where email = $1', [email])
  if (rows.length) return rows[0].id
  const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true })
  if (error) throw error
  return data.user.id
}

await db.connect()
try {
  const reviewer = await account('admin')
  const host = await account('alex')
  const guest = await account('sam')
  await db.query('begin')
  await db.query(`alter role peermock_app login password '${password}'`)
  await db.query(`
    insert into peermock.members (id, admin, nickname, approved_at, linkedin, company, title) values
      ($1, true, 'Local Admin', now(), 'https://www.linkedin.com/in/peermock-demo-admin', 'Example Labs', 'Manager'),
      ($2, false, 'Alex', now(), 'https://www.linkedin.com/in/peermock-demo-alex', 'Example Labs', 'Engineer'),
      ($3, false, 'Sam', now(), 'https://www.linkedin.com/in/peermock-demo-sam', 'Example Studio', 'Engineer')
    on conflict (id) do nothing
  `, [reviewer, host, guest])
  await db.query('insert into peermock.invite (digest) values ($1) on conflict do nothing', [digest])
  const { rows: [code] } = await db.query('select digest from peermock.invite')
  await db.query(`
    insert into peermock.slots (id, host_id, kind, starts_at, topic, meeting_url) values
      ('00000000-0000-4000-8000-000000000001', $1, 'Coding', now() + interval '1 day', 'Trees', 'https://meet.example.test/trees'),
      ('00000000-0000-4000-8000-000000000002', $2, 'System Design', now() + interval '2 days', 'URL shortener', 'https://meet.example.test/design'),
      ('00000000-0000-4000-8000-000000000003', $1, 'Behavioral', now() - interval '2 hours', 'Teamwork', 'https://meet.example.test/team')
    on conflict (id) do nothing
  `, [host, guest])
  await db.query(`
    insert into peermock.bookings (id, slot_id, guest_id)
    values ('00000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-000000000003', $1)
    on conflict (id) do nothing
  `, [guest])
  await db.query('commit')

  database.username = 'peermock_app'
  database.password = password
  writeFileSync('.env.peermock.local', [
    'NEXT_PUBLIC_SUPABASE_URL=' + local.API_URL,
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=' + local.PUBLISHABLE_KEY,
    'DATABASE_URL=' + database.href,
    'MAILPIT_URL=' + local.MAILPIT_URL,
    '',
  ].join('\n'), { mode: 0o600 })
  console.log('Run npm run dev:local and sign in as admin@example.test, alex@example.test or sam@example.test.')
  console.log('Mailpit:', local.MAILPIT_URL)
  console.log('Invite:', code.digest === digest ? invite : 'Previously changed. Generate a new code in the local admin page.')
} finally {
  await db.end()
}
