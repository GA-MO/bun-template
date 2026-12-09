import { createLanguageModel } from './ai/model'
import { createApp } from './app'
import { createDatabase } from './db/client'
import { parseEnv } from './env'
import { serverBodyBackstopBytes } from './http/body-limit'

const env = parseEnv(process.env)
const { db, close } = createDatabase({
  url: env.DATABASE_URL,
  poolMax: env.DATABASE_POOL_MAX,
  prepare: env.DATABASE_PREPARE
})
const model = await createLanguageModel(env)

const app = createApp({ db, model, docs: env.NODE_ENV !== 'production' }).listen({
  port: env.PORT,
  maxRequestBodySize: serverBodyBackstopBytes
})

console.log(`Listening on http://localhost:${env.PORT}${env.NODE_ENV === 'production' ? '' : ' (docs at /openapi)'}`)

process.on('SIGTERM', async () => {
  await app.stop()
  await close()
  process.exit(0)
})
