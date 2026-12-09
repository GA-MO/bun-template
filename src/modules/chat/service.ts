import { convertToModelMessages, isStepCount, type LanguageModel, safeValidateUIMessages, streamText, tool } from 'ai'
import { AppError } from '../../lib/errors'
import type { NotesService } from '../notes/service'
import { ChatModel } from './model'

const instructions =
  'You help the user find and summarise their notes. Call searchNotes before answering questions about notes. Answer in the language the user writes.'

export function createChatTools(notes: NotesService) {
  return {
    searchNotes: tool({
      description: 'Search the user notes by words in the title or body. Returns the newest matches first.',
      inputSchema: ChatModel.searchNotesInput,
      execute: async ({ query, limit }) => {
        const page = await notes.list({ q: query, page: 1, pageSize: limit })
        return {
          total: page.total,
          notes: page.items.map(({ id, title, body }) => ({ id, title, excerpt: body.slice(0, 280) }))
        }
      }
    })
  }
}

export function createChatService({ model, notes }: { model: LanguageModel | undefined; notes: NotesService }) {
  const tools = createChatTools(notes)

  return {
    async stream(messages: ChatModel['body']['messages'], abortSignal: AbortSignal) {
      if (!model) {
        throw new AppError(
          'unavailable',
          'AI chat is turned off. Set AI_PROVIDER=openrouter with OPENROUTER_API_KEY and OPENROUTER_MODEL, or AI_PROVIDER=mock for a local demo.'
        )
      }
      const validated = await safeValidateUIMessages({ messages, tools })
      if (!validated.success) {
        throw new AppError('validation', `messages are not valid AI SDK UI messages. ${validated.error.message}`)
      }
      const result = streamText({
        model,
        instructions,
        messages: await convertToModelMessages(validated.data, { tools }),
        tools,
        stopWhen: isStepCount(5),
        abortSignal
      })
      return result.toUIMessageStreamResponse()
    }
  }
}

export type ChatService = ReturnType<typeof createChatService>
