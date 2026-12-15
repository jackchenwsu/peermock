import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

const local = parseEnv(readFileSync('.env.peermock.local', 'utf8'))
for (const key of ['DATABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL']) {
  const url = new URL(local[key])
  if (url.hostname !== '127.0.0.1' || url.search) throw new Error('Run npm run setup:local to restore local URLs.')
}

// Explicit environment values take precedence over existing Next.js .env files.
const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    DATABASE_URL: local.DATABASE_URL,
    NEXT_PUBLIC_SUPABASE_URL: local.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: local.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    APP_URL: 'http://127.0.0.1:3000',
    DATABASE_CA_CERT: '', RESEND_API_KEY: '', MAIL_FROM: '', CRON_SECRET: '',
  },
})
child.on('exit', (code) => { process.exitCode = code ?? 1 })
