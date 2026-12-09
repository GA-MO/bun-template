import { z } from 'zod'
import { text } from '../../lib/text'

const part = z.union(
  [
    z.looseObject({
      type: z.union([z.enum(['text', 'reasoning', 'step-start']), z.string().regex(/^tool-[\w-]{1,64}$/)])
    }),
    z.looseObject({ type: z.enum(['file', 'reasoning-file']), url: z.string().startsWith('data:') })
  ],
  'Parts may be text, reasoning, step-start, tool-<name>, or file with a data: URL. Remote URLs and other part types are not accepted.'
)

const uiMessage = z.looseObject({
  id: z.string().min(1).max(100),
  role: z.enum(['user', 'assistant'], 'role must be user or assistant'),
  parts: z.array(part).min(1).max(50)
})

export const ChatModel = {
  body: z.strictObject({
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
