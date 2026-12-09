import { z } from 'zod'
import { nulMessage, text } from '../../lib/text'

const base64DataUrl =
  /^data:[\w.+-]+\/[\w.+-]+(?:;[\w.+-]+=[^;,]*)*;base64,(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=|[A-Za-z0-9+/]{4})$/

const filePartKeys = new Set(['type', 'mediaType', 'filename', 'url', 'providerMetadata'])

const filePart = z
  .looseObject({
    type: z.enum(['file', 'reasoning-file']),
    mediaType: z.string().min(1).max(255),
    filename: z.string().max(255).optional(),
    url: z
      .string()
      .regex(
        base64DataUrl,
        'url must be a base64 data URL such as data:image/png;base64,iVBORw0KGgo=. Remote URLs are not accepted.'
      ),
    providerMetadata: z.record(z.string(), z.unknown()).optional()
  })
  .superRefine((value, context) => {
    const extra = Object.keys(value).filter((key) => !filePartKeys.has(key))
    if (extra.length > 0) {
      context.addIssue({
        code: 'custom',
        message: `File parts accept only type, mediaType, filename, url and providerMetadata. Remove ${extra.join(', ')}.`
      })
    }
  })
  .meta({ additionalProperties: false })

export const callableToolName = /^[\w-]{1,64}$/

const maxInventedToolNameLength = 256
const controlCharacter = /\p{Cc}/u

const inventedToolPartType = z.string().refine((type) => {
  const name = type.slice('tool-'.length)
  return (
    type.startsWith('tool-') &&
    name.length >= 1 &&
    name.length <= maxInventedToolNameLength &&
    !controlCharacter.test(name)
  )
})

const part = z.union(
  [
    z.looseObject({ type: z.enum(['text', 'reasoning', 'step-start']) }),
    z.looseObject({ type: z.templateLiteral(['tool-', z.string().regex(callableToolName)]) }),
    z.looseObject({ type: inventedToolPartType, state: z.enum(['output-available', 'output-error']) }),
    filePart
  ],
  'Part type must be text, reasoning, step-start, file, reasoning-file or tool-<name> (name up to 64 letters, digits, _ or -).'
)

const uiMessage = z
  .looseObject({
    id: z.string().min(1).max(100),
    role: z.enum(['user', 'assistant'], 'role must be user or assistant'),
    parts: z.array(part).min(1).max(50)
  })
  .superRefine((message, context) => {
    if (message.role !== 'user') return
    message.parts.forEach((part, index) => {
      const content = part.type === 'text' || part.type === 'reasoning' ? part['text'] : undefined
      if (typeof content === 'string' && content.includes('\u0000')) {
        context.addIssue({ code: 'custom', path: ['parts', index, 'text'], message: nulMessage('text') })
      }
    })
  })

export const ChatModel = {
  body: z.strictObject({
    id: z
      .string()
      .max(200)
      .optional()
      .describe('Chat id that useChat sends. The server keeps no chats, so it ignores it.'),
    trigger: z
      .enum(['submit-message', 'regenerate-message'])
      .optional()
      .describe('Sent by useChat. Ignored: the answer always continues the messages as sent.'),
    messageId: z.string().max(200).optional().describe('Sent by useChat when it regenerates a message. Ignored.'),
    messages: z
      .array(uiMessage)
      .min(1, 'Send at least one message')
      .max(100, 'Send 100 messages or fewer; trim older turns first')
  }),
  searchNotesInput: z.object({
    query: text('query').trim().min(1).max(100).describe('Words to look for in note titles and bodies'),
    limit: z.number().int().min(1).max(10).default(5).describe('How many notes to return, 1 to 10')
  })
}

export type ChatModel = { [K in keyof typeof ChatModel]: z.infer<(typeof ChatModel)[K]> }
