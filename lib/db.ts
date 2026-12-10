import { Pool, type PoolClient } from 'pg'

const globalDb = globalThis as typeof globalThis & { peermockPool?: Pool }

export function db() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required')
  const ca = process.env.DATABASE_CA_CERT
  return globalDb.peermockPool ??= new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: ca ? { ca: Buffer.from(ca, 'base64'), rejectUnauthorized: true } : undefined,
    max: 4,
  })
}

export async function transaction<T>(run: (client: PoolClient) => Promise<T>) {
  const client = await db().connect()
  try {
    await client.query('begin')
    // Serialize short state transitions, including cross-role schedule checks.
    await client.query('select pg_advisory_xact_lock(20261207, 1)')
    const result = await run(client)
    await client.query('commit')
    return result
  } catch (error) {
    await client.query('rollback')
    throw error
  } finally {
    client.release()
  }
}
