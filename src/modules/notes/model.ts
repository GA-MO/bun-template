import { z } from 'zod'
import { Page, PageQuery } from '../../lib/pagination'
import { text } from '../../lib/text'

const title = text('Title').trim().min(1, 'Title cannot be empty').max(200, 'Title must be 200 characters or fewer')

const body = text('Body').max(10_000, 'Body must be 10,000 characters or fewer')

export const NoteModel = {
  params: z.object({ id: z.uuid('Note id must be a UUID') }),
  listQuery: PageQuery.extend({
    q: text('Search text').trim().max(100, 'Search text must be 100 characters or fewer').optional()
  }),
  create: z.strictObject({ title, body: body.default('') }),
  update: z
    .strictObject({ title: title.optional(), body: body.optional() })
    .refine((patch) => patch.title !== undefined || patch.body !== undefined, 'Send at least one of title or body'),
  note: z.object({
    id: z.uuid(),
    title: z.string(),
    body: z.string(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime()
  })
}

export const NotePage = Page(NoteModel.note)

export type NoteModel = { [K in keyof typeof NoteModel]: z.infer<(typeof NoteModel)[K]> }
export type NotePage = z.infer<typeof NotePage>
