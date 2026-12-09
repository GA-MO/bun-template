---
name: add-migration
description: Change the database schema and produce the Drizzle migration. Use when a table or column is added, changed or removed.
---

# Add a migration

1. Edit `src/db/schema.ts`. Use camelCase property names; `casing: 'snake_case'` turns them into snake_case columns.
2. `bun run db:generate -- --name <what_changed>`. drizzle-kit writes `drizzle/<number>_<what_changed>.sql` and updates `drizzle/meta/`.
3. Read the SQL file. Check for drops or renames you did not intend: drizzle-kit asks interactively when it cannot tell a rename from a drop and add.
4. Write SQL that both PGlite and the production Postgres major accept. PGlite is Postgres 19; production may be older (see `docs/decisions/0005-tests-on-pglite.md`).
5. `bun test`. Every test database applies all migrations from scratch, so a broken migration fails here.
6. Locally, `bun run dev` applies new migrations on start. Against a real database: `DATABASE_URL=... bun run db:migrate`.
7. Commit the SQL file and `drizzle/meta/` together. Never edit a migration that is already on a shared branch; add a new one.
