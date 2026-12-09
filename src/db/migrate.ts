import { migrate } from 'drizzle-orm/bun-sql/migrator'
import type { Database } from './client'

export const migrationsFolder = new URL('../../drizzle', import.meta.url).pathname

export function runMigrations(db: Database) {
  return migrate(db, { migrationsFolder })
}
