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

if (env.API_TOKENS.length === 0) {
  console.warn(
    'API_TOKENS is empty, so /chat accepts requests without a token. Set it before anyone else can reach this server.'
  )
}

const app = createApp({
  db,
  model,
  docs: env.NODE_ENV !== 'production',
  access: { tokens: env.API_TOKENS, perMinute: env.CHAT_RATE_LIMIT }
}).listen({
  port: env.PORT,
  maxRequestBodySize: serverBodyBackstopBytes
})

console.log(`Listening on http://localhost:${env.PORT}${env.NODE_ENV === 'production' ? '' : ' (docs at /openapi)'}`)

process.on('SIGTERM', async () => {
  await app.stop()
  await close()
  process.exit(0)
})
