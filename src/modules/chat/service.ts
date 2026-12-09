import {
  convertToModelMessages,
  getToolName,
  InvalidToolInputError,
  isStepCount,
  isToolUIPart,
  type LanguageModel,
  safeValidateUIMessages,
  streamText,
  TypeValidationError,
  tool,
  type UIMessage
} from 'ai'
import { z } from 'zod'
import { AppError, type FieldError, fieldError } from '../../lib/errors'
import type { NotesService } from '../notes/service'
import { ChatModel, callableToolName } from './model'

const Issues = z.object({
  issues: z.array(z.object({ path: z.array(z.union([z.string(), z.number()])), message: z.string() }))
})

function messageErrors(error: unknown, messages: ChatModel['body']['messages']): FieldError[] {
  if (!TypeValidationError.isInstance(error)) return []
  const prefix = error.context?.field?.match(/[^.[\]]+/g) ?? ['messages']
  const input = { messages }
  if (typeof error.cause === 'string') return [fieldError({ in: 'body', path: prefix, message: error.cause, input })]
  const parsed = Issues.safeParse(error.cause)
  if (!parsed.success) return []
  return parsed.data.issues
    .slice(0, 20)
    .map(({ path, message }) => fieldError({ in: 'body', path: [...prefix, ...path], message, input }))
}

function callableHistory(messages: UIMessage[]) {
  return messages.flatMap((message) => {
    const parts = message.parts.filter((part) => !isToolUIPart(part) || callableToolName.test(getToolName(part)))
    return parts.some((part) => part.type !== 'step-start') ? [{ ...message, parts }] : []
  })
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
        const errors = messageErrors(validated.error, messages)
        const first = errors[0]?.message
        throw new AppError(
          'validation',
          `messages are not valid AI SDK UI messages.${first ? ` First: ${first}` : ''}`,
          errors
        )
      }
      const history = callableHistory(validated.data)
      if (history.length === 0) {
        throw new AppError(
          'validation',
          'messages hold only tool calls the model cannot read. Send a user message with text or a file.',
          [
            fieldError({
              in: 'body',
              path: ['messages'],
              message: 'Send a user message with text or a file',
              input: {}
            })
          ]
        )
      }
      const result = streamText({
        model,
        instructions,
        messages: await convertToModelMessages(history, { tools }),
        tools,
        stopWhen: isStepCount(5),
        abortSignal
      })
      return result.toUIMessageStreamResponse({ onError: streamErrorText })
    }
  }
}

export type ChatService = ReturnType<typeof createChatService>
