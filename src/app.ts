import { openapi } from '@elysia/openapi'
import type { LanguageModel } from 'ai'
import { Elysia } from 'elysia'
import type { Database } from './db/client'
import { type ApiTokenOptions, apiToken, apiTokenScheme } from './http/api-token'
import { bodyLimit } from './http/body-limit'
import { jsonOnly } from './http/json-only'
import { problemDetails } from './http/problem'
import { chatModule } from './modules/chat'
import { createChatService } from './modules/chat/service'
import { notesModule } from './modules/notes'
import { createNotesService } from './modules/notes/service'

export type AppOptions = {
  db: Database
  model: LanguageModel | undefined
  docs: boolean
  access: ApiTokenOptions
}

export function createApp({ db, model, docs, access }: AppOptions) {
  const notes = createNotesService(db)
  const chat = createChatService({ model, notes })

  return new Elysia()
    .use(bodyLimit)
    .use(jsonOnly)
    .use(problemDetails)
    .use(
      openapi({
        enabled: docs,
        documentation: {
          info: { title: 'bun-template API', version: '0.0.0' },
          components: { securitySchemes: apiTokenScheme },
          tags: [
            { name: 'Notes', description: 'Example CRUD module' },
            { name: 'Chat', description: 'Example AI module' }
          ]
        }
      })
    )
    .get('/health', () => ({ ok: true }), { detail: { summary: 'Liveness check', tags: ['System'] } })
    .use(notesModule(notes))
    .use(chatModule(chat, apiToken(access)))
}

export type App = ReturnType<typeof createApp>
