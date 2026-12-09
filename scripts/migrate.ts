import { createDatabase } from '../src/db/client'
import { runMigrations } from '../src/db/migrate'
import { parseEnv } from '../src/env'

const env = parseEnv(process.env)
const { db, close } = createDatabase({ url: env.DATABASE_URL, poolMax: 1, prepare: env.DATABASE_PREPARE })
await runMigrations(db)
await close()
console.log('Migrations applied')
