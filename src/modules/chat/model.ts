import { z } from 'zod'
import { text } from '../../lib/text'

const partType = z.union(
  [z.enum(['text', 'reasoning', 'step-start']), z.templateLiteral(['tool-', z.string()])],
  'Parts may be text, reasoning, step-start or tool-<name>. Files and URLs are not accepted.'
)

const uiMessage = z.looseObject({
  id: z.string().min(1).max(100),
  role: z.enum(['user', 'assistant'], 'role must be user or assistant'),
  parts: z
    .array(z.looseObject({ type: partType }))
    .min(1)
    .max(50)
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
