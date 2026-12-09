import { createApp } from '../src/app'
import { createDatabase } from '../src/db/client'

const specFile = new URL('../openapi.json', import.meta.url).pathname

export async function buildSpec() {
  const { db, close } = createDatabase({ url: 'postgres://unused@127.0.0.1:1/unused', poolMax: 1, prepare: false })
  const app = createApp({ db, model: undefined, docs: true })
  const response = await app.handle(new Request('http://localhost/openapi/json'))
  await close()
  return `${JSON.stringify(await response.json(), null, 2)}\n`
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
