import { join } from 'node:path'
import { migrate } from 'drizzle-orm/bun-sql/migrator'
import type { Database } from './client'

export const migrationsFolder = join(import.meta.dir, '../../drizzle')

export function runMigrations(db: Database) {
  return migrate(db, { migrationsFolder })
}
