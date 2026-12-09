import { mkdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { createDatabase } from '../src/db/client'
import { runMigrations } from '../src/db/migrate'

export async function startLocalPostgres(dataDir?: string) {
  if (dataDir) await mkdir(dataDir, { recursive: true })
  const pglite = await PGlite.create(dataDir)
  const server = new PGLiteSocketServer({ db: pglite, port: 0 })
  await server.start()
  return {
    url: `postgres://postgres@${server.getServerConn()}/postgres`,
    async stop() {
      await server.stop()
      await pglite.close()
    }
  }
}

export async function createTestDatabase() {
  const postgres = await startLocalPostgres()
  const { db, close } = createDatabase({ url: postgres.url, poolMax: 1, prepare: true })
  await runMigrations(db)
  return {
    db,
    async stop() {
      await close()
      await postgres.stop()
    }
  }
}
