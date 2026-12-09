# 0005. Tests run against PGlite over the Postgres wire protocol

Date: 2026-12-10. Status: accepted.

## Decision

Tests use a real Postgres engine with no Docker and no mocks:

1. `scripts/local-postgres.ts` starts PGlite (`@electric-sql/pglite`, Postgres compiled to WebAssembly) in memory.
2. `@electric-sql/pglite-socket` serves it on a random localhost port over the Postgres wire protocol.
3. The app connects with the same Bun.SQL driver and Drizzle setup it uses in production, then runs the real migrations.

So the tests exercise the production driver, the SQL Drizzle generates, and the migration files. `bun run dev` uses the same setup with data kept in `.data/pglite` when `DATABASE_URL` is not set.

Each test file starts its own instance. Startup measured at about 0.5 s (spike on 2026-12-10).

## Rejected

- Docker Postgres. The owner's laptop does not run Docker for this.
- `drizzle-orm/pglite` in tests. It skips the wire protocol and the Bun.SQL driver, so a driver bug would only show up in production.
- Mocking the database. The brief forbids it, and mocks test the mock.

## How PGlite differs from a real Postgres server

| Difference | Effect here |
|---|---|
| One backend session. The socket server queues all clients into it. | The test and dev pools use one connection (`DATABASE_POOL_MAX=1`). Concurrency, locking and isolation bugs do not show up in tests. |
| Prepared statements live in that one session, so names from one client clash with the next (`prepared statement "P0" already exists`, seen on 2026-12-10 when the dev migrator and the app connected one after the other). | `startLocalPostgres()` returns the connection options for every local use (tests, `bun run dev`, `bun run openapi`): one connection, named prepared statements off. Production keeps them on (`DATABASE_PREPARE=true`), so the prepared-statement path is not covered by tests. |
| `pglite@0.6.1` reports `PostgreSQL 19.0`. Production may run an older major. | SQL that only newer Postgres accepts (for example `uuidv7()`, Postgres 18 and later) passes tests and fails in production. Keep production on a recent major or check new SQL there. |
| Runs inside the Bun process as WebAssembly. | Query timings in tests are not production timings. |
| Extensions are separate packages. | `pglite-socket` pulls the PGlite extension packages in as peers (dev only). |
