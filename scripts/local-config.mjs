import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

export const appUrl = 'http://127.0.0.1:3000'

const protocols = {
  APP_URL: ['http:'],
  NEXT_PUBLIC_SUPABASE_URL: ['http:'],
  DATABASE_URL: ['postgresql:', 'postgres:'],
  MAILPIT_URL: ['http:'],
}

// An exact match, so lookalikes such as 127.0.0.1.example.test fail.
export function isLocal(url) {
  return url.hostname === '127.0.0.1'
}

// Query parameters can redirect a database connection. The value may hold a password, so errors only name the setting.
export function localAddress(name, value) {
  const url = URL.canParse(value) ? new URL(value) : undefined
  if (!url || !isLocal(url) || url.search || !protocols[name].includes(url.protocol)) {
    throw new Error(`${name} must be a local 127.0.0.1 address. Run npm run setup:local to restore the local settings.`)
  }
  return url
}

export function readLocalEnv() {
  let file
  try {
    file = readFileSync('.env.peermock.local', 'utf8')
  } catch {
    throw new Error('Cannot read .env.peermock.local. Run npm run setup:local first.')
  }
  return parseEnv(file)
}

export function smokeSettings(local) {
  const settings = { APP_URL: appUrl, ...local }
  for (const name of Object.keys(protocols)) localAddress(name, settings[name])
  return settings
}

// Explicit environment values take precedence over existing Next.js .env files.
export function appEnvironment(local) {
  return {
    DATABASE_URL: local.DATABASE_URL,
    NEXT_PUBLIC_SUPABASE_URL: local.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: local.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    APP_URL: appUrl,
    GOOGLE_SIGN_IN_ENABLED: local.GOOGLE_SIGN_IN_ENABLED ?? '',
    DATABASE_CA_CERT: '', RESEND_API_KEY: '', MAIL_FROM: '', CRON_SECRET: '',
  }
}
