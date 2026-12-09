import { join } from 'node:path'
import { createDatabase, type DatabaseOptions } from '../src/db/client'
import { runMigrations } from '../src/db/migrate'
import { startLocalPostgres } from './local-postgres'

async function database() {
  const external = process.env['DATABASE_URL']
  if (external) {
    const options: DatabaseOptions = { url: external, poolMax: 1, prepare: true }
    return { options, local: undefined, env: {} }
  }
  const local = await startLocalPostgres(join(import.meta.dir, '../.data/pglite'))
  const { url, poolMax, prepare } = local.options
  console.log(`Local Postgres (PGlite) at ${url}, data in .data/pglite`)
  const env = { DATABASE_URL: url, DATABASE_POOL_MAX: String(poolMax), DATABASE_PREPARE: String(prepare) }
  return { options: local.options, local, env }
}

const { options, local, env } = await database()

const migrator = createDatabase(options)
await runMigrations(migrator.db)
await migrator.close()

const app = Bun.spawn(['bun', '--watch', 'src/index.ts'], {
  env: { NODE_ENV: 'development', ...process.env, ...env },
  stdio: ['inherit', 'inherit', 'inherit']
})

const stopApp = () => app.kill('SIGTERM')
process.on('SIGINT', stopApp)
process.on('SIGTERM', stopApp)

await app.exited
await local?.stop()
process.exit(app.exitCode ?? 0)
