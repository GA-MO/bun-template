import { join } from 'node:path'
import { createApp } from '../src/app'
import { createDatabase } from '../src/db/client'
import { startLocalPostgres } from './local-postgres'

const specFile = join(import.meta.dir, '../openapi.json')

export async function buildSpec() {
  const postgres = await startLocalPostgres()
  const { db, close } = createDatabase(postgres.options)
  try {
    const app = createApp({ db, model: undefined, docs: true, access: { tokens: [], perMinute: 1 } })
    const response = await app.handle(new Request('http://localhost/openapi/json'))
    return `${JSON.stringify(await response.json(), null, 2)}\n`
  } finally {
    await close()
    await postgres.stop()
  }
}

if (import.meta.main) {
  const spec = await buildSpec()
  if (process.argv.includes('--check')) {
    const committed = await Bun.file(specFile)
      .text()
      .catch(() => '')
    if (committed !== spec) {
      console.error('openapi.json does not match the routes in src. Run `bun run openapi` and commit openapi.json.')
      process.exit(1)
    }
    console.log('openapi.json matches the code')
  } else {
    await Bun.write(specFile, spec)
    console.log(`Wrote ${specFile}`)
  }
}
