import {
  convertToModelMessages,
  InvalidToolInputError,
  isStepCount,
  type LanguageModel,
  safeValidateUIMessages,
  streamText,
  TypeValidationError,
  tool
} from 'ai'
import { z } from 'zod'
import { AppError, bodyPointer, type FieldError } from '../../lib/errors'
import type { NotesService } from '../notes/service'
import { ChatModel } from './model'

const Issues = z.object({
  issues: z.array(z.object({ path: z.array(z.union([z.string(), z.number()])), message: z.string() }))
})

function messageErrors(error: unknown): FieldError[] {
  if (!TypeValidationError.isInstance(error)) return []
  const prefix = error.context?.field?.match(/[^.[\]]+/g) ?? ['messages']
  if (typeof error.cause === 'string') return [{ in: 'body', pointer: bodyPointer(prefix), detail: error.cause }]
  const parsed = Issues.safeParse(error.cause)
  if (!parsed.success) return []
  return parsed.data.issues.slice(0, 20).map(({ path, message }) => ({
    in: 'body',
    pointer: bodyPointer([...prefix, ...path]),
    detail: message
  }))
}

function streamErrorText(error: unknown) {
  if (error instanceof AppError) return error.message
  if (InvalidToolInputError.isInstance(error))
    return `The assistant called ${error.toolName} with input outside its schema.`
  console.error(error)
  return 'The assistant hit an error. Try again.'
}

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
        const errors = messageErrors(validated.error)
        const first = errors[0]?.detail
        throw new AppError(
          'validation',
          `messages are not valid AI SDK UI messages.${first ? ` First: ${first}` : ''}`,
          errors
        )
      }
      const result = streamText({
        model,
        instructions,
        messages: await convertToModelMessages(validated.data, { tools }),
        tools,
        stopWhen: isStepCount(5),
        abortSignal
      })
      return result.toUIMessageStreamResponse({ onError: streamErrorText })
    }
  }
}

export type ChatService = ReturnType<typeof createChatService>
