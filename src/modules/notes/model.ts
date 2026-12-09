import { z } from 'zod'
import { text } from '../../lib/text'

const title = text('Title').trim().min(1, 'Title cannot be empty').max(200, 'Title must be 200 characters or fewer')

const body = text('Body').max(10_000, 'Body must be 10,000 characters or fewer')

const cursorMessage = 'pass nextCursor from the previous page unchanged, or leave cursor out for the first page'

export function encodeCursor(id: string) {
  return Buffer.from(id.replaceAll('-', ''), 'hex').toString('base64url')
}

function decodeCursor(cursor: string) {
  const hex = Buffer.from(cursor, 'base64url').toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

const cursor = z
  .string({ error: cursorMessage })
  .regex(/^(?:[A-Za-z0-9_-]{22})?$/, cursorMessage)
  .transform((raw) => (raw === '' ? undefined : decodeCursor(raw)))
  .optional()
  .describe('nextCursor from the previous page. Leave out for the first page.')

const defaultLimit = 20

const limit = z
  .string({ error: 'invalid integer' })
  .refine((raw) => /^(?:[+-]?\d+)?$/.test(raw), { error: 'invalid integer', abort: true })
  .transform((raw) => (raw === '' ? defaultLimit : Number(raw)))
  .pipe(
    z
      .number()
      .int({ error: 'invalid integer', abort: true })
      .min(1, 'expected number >= 1')
      .max(100, 'expected number <= 100')
  )
  .default(defaultLimit)
  .meta({ type: 'integer', minimum: 1, maximum: 100 })
  .describe('Notes per page, 1 to 100. Leave out or empty for 20.')

export const NoteModel = {
  params: z.object({ id: z.uuid('Note id must be a UUID') }),
  listQuery: z.object({ cursor, limit }),
  create: z.strictObject({ title, body: body.default('') }),
  note: z.object({
    id: z.uuid(),
    title: z.string(),
    body: z.string(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime()
  })
}

export const NoteList = z.object({
  items: z.array(NoteModel.note),
  nextCursor: z.string().optional().describe('Pass as cursor to get the next page. Missing on the last page.')
})

export type NoteModel = { [K in keyof typeof NoteModel]: z.infer<(typeof NoteModel)[K]> }
export type NoteList = z.infer<typeof NoteList>
