import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

export const notes = pgTable(
  'notes',
  {
    id: uuid().primaryKey().defaultRandom(),
    title: text().notNull(),
    body: text().notNull().default(''),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow()
  },
  (table) => [index('notes_newest_first_idx').on(table.createdAt.desc(), table.id.desc())]
)
