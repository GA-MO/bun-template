import { count, desc, eq, lt, sql } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { notes } from '../../db/schema'
import { AppError } from '../../lib/errors'
import { encodeCursor, type NoteList, type NoteModel } from './model'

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

function notFound(id: string) {
  return new AppError('not_found', `No note has id ${id}. It may have been deleted.`)
}

export function createNotesService(db: Database) {
  return {
    async list({ cursor, limit }: NoteModel['listQuery']): Promise<NoteList> {
      const rows = await db
        .select()
        .from(notes)
        .where(cursor ? lt(notes.id, cursor) : undefined)
        .orderBy(desc(notes.id))
        .limit(limit + 1)
      const items = rows.slice(0, limit).map(toNote)
      const last = items.at(-1)
      return rows.length > limit && last ? { items, nextCursor: encodeCursor(last.id) } : { items }
    },

    async search(query: string, limit: number) {
      const matches = sql`strpos(lower(${notes.title} || ' ' || ${notes.body}), lower(${query})) > 0`
      const rows = await db.select().from(notes).where(matches).orderBy(desc(notes.id)).limit(limit)
      if (rows.length < limit) return { total: rows.length, notes: rows.map(toNote) }
      const [totals] = await db.select({ total: count() }).from(notes).where(matches)
      return { total: totals?.total ?? rows.length, notes: rows.map(toNote) }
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

    async replace(id: string, input: NoteModel['create']) {
      const [row] = await db
        .update(notes)
        .set({ ...input, updatedAt: sql`now()` })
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
