import { createDatabase } from '../src/db/client'
import { runMigrations } from '../src/db/migrate'
import { startLocalPostgres } from './local-postgres'

async function database() {
  const external = process.env['DATABASE_URL']
  if (external) return { url: external, local: undefined, env: {} }
  const local = await startLocalPostgres(new URL('../.data/pglite', import.meta.url).pathname)
  console.log(`Local Postgres (PGlite) at ${local.url}, data in .data/pglite`)
  return { url: local.url, local, env: { DATABASE_URL: local.url, DATABASE_POOL_MAX: '1', DATABASE_PREPARE: 'false' } }
}

const { url, local, env } = await database()

const migrator = createDatabase({ url, poolMax: 1, prepare: !local })
await runMigrations(migrator.db)
await migrator.close()

const app = Bun.spawn(['bun', '--watch', 'src/index.ts'], {
  env: { ...process.env, ...env },
  stdio: ['inherit', 'inherit', 'inherit']
})

const stopApp = () => app.kill('SIGTERM')
process.on('SIGINT', stopApp)
process.on('SIGTERM', stopApp)

await app.exited
await local?.stop()
process.exit(app.exitCode ?? 0)
