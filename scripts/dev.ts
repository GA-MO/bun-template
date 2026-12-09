import { createDatabase } from '../src/db/client'
import { runMigrations } from '../src/db/migrate'
import { startLocalPostgres } from './local-postgres'

const external = process.env['DATABASE_URL']
const local = external ? undefined : await startLocalPostgres(new URL('../.data/pglite', import.meta.url).pathname)
const url = external ?? local?.url ?? ''
const poolMax = local ? '1' : (process.env['DATABASE_POOL_MAX'] ?? '10')

const migrator = createDatabase({ url, poolMax: 1 })
await runMigrations(migrator.db)
await migrator.close()

console.log(local ? `Local Postgres (PGlite) at ${url}, data in .data/pglite` : 'Using DATABASE_URL')

const app = Bun.spawn(['bun', '--watch', 'src/index.ts'], {
  env: { ...process.env, DATABASE_URL: url, DATABASE_POOL_MAX: poolMax },
  stdio: ['inherit', 'inherit', 'inherit']
})

async function shutdown() {
  app.kill()
  await app.exited
  await local?.stop()
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
await app.exited
await local?.stop()
