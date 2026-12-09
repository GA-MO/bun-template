import { SQL } from 'bun'
import { drizzle } from 'drizzle-orm/bun-sql'
import * as schema from './schema'

export type DatabaseOptions = { url: string; poolMax: number }

export function createDatabase({ url, poolMax }: DatabaseOptions) {
  const client = new SQL(url, { max: poolMax })
  const db = drizzle({ client, schema, casing: 'snake_case' })
  return { db, close: () => client.close() }
}

export type Database = ReturnType<typeof createDatabase>['db']
