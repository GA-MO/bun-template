import { count, desc, eq, ilike, or, sql } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { notes } from '../../db/schema'
import { AppError } from '../../lib/errors'
import { offsetOf, toPage } from '../../lib/pagination'
import type { NoteModel, NotePage } from './model'

type NoteRow = typeof notes.$inferSelect

function toNote(row: NoteRow): NoteModel['note'] {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  }
}

function escapeLike(text: string) {
  return text.replace(/[\\%_]/g, (char) => `\\${char}`)
}

function notFound(id: string) {
  return new AppError('not_found', `No note has id ${id}. It may have been deleted.`)
}

export function createNotesService(db: Database) {
  return {
    async list(query: NoteModel['listQuery']): Promise<NotePage> {
      const pattern = query.q ? `%${escapeLike(query.q)}%` : undefined
      const where = pattern ? or(ilike(notes.title, pattern), ilike(notes.body, pattern)) : undefined
      const [rows, [totals]] = await Promise.all([
        db
          .select()
          .from(notes)
          .where(where)
          .orderBy(desc(notes.createdAt), desc(notes.id))
          .limit(query.pageSize)
          .offset(offsetOf(query)),
        db.select({ total: count() }).from(notes).where(where)
      ])
      return toPage(rows.map(toNote), totals?.total ?? 0, query)
    },

    async get(id: string) {
      const [row] = await db.select().from(notes).where(eq(notes.id, id))
      if (!row) throw notFound(id)
      return toNote(row)
    },

    async create(input: NoteModel['create']) {
      const [row] = await db.insert(notes).values(input).returning()
      if (!row) throw new AppError('internal', 'The note was not saved. Try again.')
      return toNote(row)
    },

    async update(id: string, patch: NoteModel['update']) {
      const [row] = await db
        .update(notes)
        .set({ ...patch, updatedAt: sql`now()` })
        .where(eq(notes.id, id))
        .returning()
      if (!row) throw notFound(id)
      return toNote(row)
    },

    async remove(id: string) {
      const [row] = await db.delete(notes).where(eq(notes.id, id)).returning({ id: notes.id })
      if (!row) throw notFound(id)
    }
  }
}

export type NotesService = ReturnType<typeof createNotesService>
