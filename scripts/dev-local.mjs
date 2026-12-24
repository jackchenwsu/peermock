import { spawn } from 'node:child_process'
import { appEnvironment, localAddress, readLocalEnv } from './local-config.mjs'

const local = readLocalEnv()
for (const name of ['DATABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL']) localAddress(name, local[name])

const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1'], {
  stdio: 'inherit',
  env: { ...process.env, ...appEnvironment(local) },
})
child.on('exit', (code) => { process.exitCode = code ?? 1 })
