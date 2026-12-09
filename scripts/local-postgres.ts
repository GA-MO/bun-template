import { mkdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { createDatabase, type DatabaseOptions } from '../src/db/client'
import { runMigrations } from '../src/db/migrate'

export async function startLocalPostgres(dataDir?: string) {
  if (dataDir) await mkdir(dataDir, { recursive: true })
  const pglite = await PGlite.create(dataDir)
  const server = new PGLiteSocketServer({ db: pglite, port: 0 })
  await server.start()
  const options: DatabaseOptions = {
    url: `postgres://postgres@${server.getServerConn()}/postgres`,
    poolMax: 1,
    prepare: false
  }
  return {
    options,
    async stop() {
      await server.stop()
      await pglite.close()
    }
  }
}

export async function createTestDatabase() {
  const postgres = await startLocalPostgres()
  const { db, close } = createDatabase(postgres.options)
  await runMigrations(db)
  return {
    db,
    async stop() {
      await close()
      await postgres.stop()
    }
  }
}
