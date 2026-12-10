# bun-template

A starting point for Bun backends, including AI backends. Elysia for HTTP, zod for every schema, Postgres through Drizzle, OpenAPI as the contract with the frontend, and the AI SDK for streaming chat. Every choice has an ADR in [`docs/decisions/`](docs/decisions/README.md) with its sources and measured numbers.

It ships two example modules:

- `notes`: CRUD with cursor pagination and RFC 9457 errors, interchangeable with go-template's `/notes`.
- `chat`: a streaming chat endpoint whose assistant can call one tool, `searchNotes`.

## Requirements

- Bun 1.4.4 or later.
- Nothing else for local work. Without `DATABASE_URL`, `bun run dev` and the tests start Postgres in-process with PGlite. No Docker.

## Start a new project

1. Copy the repo without its history:

   ```sh
   git clone --depth 1 git@github.com:GA-MO/bun-template.git my-api
   cd my-api
   rm -rf .git && git init
   ```

2. Rename the project in `package.json` (`name`) and in `src/app.ts` (`documentation.info.title`).
3. Install and check:

   ```sh
   bun install
   bun run check
   ```

4. Run it:

   ```sh
   bun run dev
   curl -X POST localhost:3000/notes -H 'content-type: application/json' -d '{"title":"First note"}'
   ```

   Docs are at `http://localhost:3000/openapi` in development.

5. Try the chat stream without an AI key. The token below is any 16+ character string you pick:

   ```sh
   AI_PROVIDER=mock API_TOKENS=local-dev-token-123 bun run dev
   curl -N -X POST localhost:3000/chat -H 'content-type: application/json' \
     -H 'authorization: Bearer local-dev-token-123' \
     -d '{"messages":[{"id":"1","role":"user","parts":[{"type":"text","text":"First"}]}]}'
   ```

   Without `API_TOKENS`, development accepts `/chat` with no header and logs a warning at startup.

6. Before deploying, set `API_TOKENS` (production refuses to start without it). Each token gets `CHAT_RATE_LIMIT` requests per minute ([ADR 0012](docs/decisions/0012-chat-access.md)).
7. Fill in Goals, Non-goals, and Users and success in `docs/design.md` before you write code.
8. Build your first module with `.claude/skills/add-module/SKILL.md`. Keep `notes` and `chat` as references until your own modules cover the same ground, then delete them. When you delete `notes`, also delete its table from `src/db/schema.ts` and replace the files in `drizzle/` with a fresh `bun run db:generate -- --name init`.

## Environment

| Variable | Default | Notes |
|---|---|---|
| `NODE_ENV` | required | `development`, `test` or `production`. `bun run dev` sets `development`. `production` turns the OpenAPI docs off and refuses `AI_PROVIDER=mock`. There is no default, so a deploy that forgets it fails at startup instead of serving docs. |
| `PORT` | `3000` | |
| `DATABASE_URL` | none | Required by `bun run start` and `bun run db:migrate`. `bun run dev` starts PGlite when it is missing. |
| `DATABASE_POOL_MAX` | `10` | |
| `DATABASE_PREPARE` | `true` | Named prepared statements. `bun run dev` sets `false` for PGlite. |
| `AI_PROVIDER` | `none` | `none`, `mock` (scripted demo model) or `openrouter`. |
| `OPENROUTER_API_KEY` | none | Required when `AI_PROVIDER=openrouter`. |
| `OPENROUTER_MODEL` | none | Required when `AI_PROVIDER=openrouter`, for example a model id from openrouter.ai. |
| `API_TOKENS` | empty | Comma-separated bearer tokens for `/chat`, each 16+ printable ASCII characters with no spaces (`openssl rand -hex 32`). Spaces around entries, empty entries and duplicates are dropped. Required in production. |
| `CHAT_RATE_LIMIT` | `10` | Requests per minute per token on each protected route, 1 to 10000. A token can burst this many at once, then gets one more every `60 / CHAT_RATE_LIMIT` seconds. |

`src/env.ts` validates all of them at startup and names every wrong variable in one error.

## Scripts

| Script | Does |
|---|---|
| `bun run dev` | Applies migrations, then runs `src/index.ts` with watch. |
| `bun run start` | Runs `src/index.ts`. Needs `NODE_ENV` and `DATABASE_URL`. |
| `bun run build` | Bundles to `dist/index.js` for `bun dist/index.js`. |
| `bun run typecheck` | `tsc` with the strict config. |
| `bun run lint` | Biome lint and format check. |
| `bun run format` | Biome fixes. |
| `bun run test` | `bun test` against PGlite. |
| `bun run audit` | `bun audit`, with one documented dev-only exception. |
| `bun run openapi` | Writes `openapi.json` from the routes. |
| `bun run openapi:check` | Fails when `openapi.json` does not match the routes. |
| `bun run check` | typecheck, lint, test, audit and `openapi:check`. |
| `bun run check:latest` | Compares every dependency with npm. Add `-- --write` to refresh the table below. |
| `bun run db:generate` | Writes a migration from `src/db/schema.ts`. |
| `bun run db:migrate` | Applies migrations to `DATABASE_URL`. Needs `NODE_ENV` too. |
| `bun run bench:validation` | Elysia `t` vs zod on the same endpoint over HTTP. |
| `bun run bench:validators` | The two validators alone. |

## Frontend types

`openapi.json` is committed and `bun run check` fails when it drifts from the code. In the frontend repo:

```sh
bunx openapi-typescript ../my-api/openapi.json -o src/api.d.ts
```

Use `bunx` rather than a local install when the frontend is on TypeScript 7: openapi-typescript 7.13 needs the TypeScript 5 compiler API. See [ADR 0003](docs/decisions/0003-openapi-contract.md).

## Bump dependencies

1. `bun run check:latest` shows what is behind.
2. `bun update --latest`. The 7-day age gate in `bunfig.toml` keeps versions younger than a week out, so a package can stay one release behind npm `latest` for a few days.
3. Read the changelog of every package that moved a minor or major version.
4. `bun run check`. Fix what breaks.
5. `bun run check:latest -- --write` to refresh the table below, then commit `package.json`, `bun.lock` and `README.md` together.

To upgrade Bun itself, run `bun upgrade`, then update `packageManager` in `package.json`.

## Versions

<!-- versions:begin -->
Checked 2026-12-10 against registry.npmjs.org.

| Package | Installed | Latest (published) | Newest allowed by age gate | Status |
|---|---|---|---|---|
| bun | 1.4.4 | 1.4.5 (2026-11-19) | 1.4.5 | behind: bump to 1.4.5 |
| @ai-sdk/provider | 4.0.40 | 4.0.40 (2026-12-01) | 4.0.40 | up to date |
| @biomejs/biome | 2.6.9 | 2.6.10 (2026-12-03) | 2.6.9 | newest allowed; 2.6.10 is under 7 days old |
| @electric-sql/pglite | 0.6.1 | 0.6.3 (2026-12-08) | 0.6.1 | newest allowed; 0.6.3 is under 7 days old |
| @electric-sql/pglite-socket | 0.3.1 | 0.3.3 (2026-12-08) | 0.3.1 | newest allowed; 0.3.3 is under 7 days old |
| @elysia/openapi | 1.4.17 | 1.4.17 (2026-11-04) | 1.4.17 | up to date |
| @openrouter/ai-sdk-provider | 3.1.0 | 3.1.0 (2026-09-19) | 3.1.0 | up to date |
| @types/autocannon | 7.12.7 | 7.12.7 (2025-05-08) | 7.12.7 | up to date |
| @types/bun | 1.4.5 | 1.4.5 (2026-11-20) | 1.4.5 | up to date |
| ai | 7.0.187 | 7.1.4 (2026-12-09) | 7.0.187 | newest allowed; 7.1.4 is under 7 days old |
| autocannon | 9.0.0 | 9.0.0 (2026-11-06) | 9.0.0 | up to date |
| drizzle-kit | 0.31.11 | 0.31.11 (2026-09-21) | 0.31.11 | up to date |
| drizzle-orm | 0.45.4 | 0.45.4 (2026-10-08) | 0.45.4 | up to date |
| elysia | 1.4.32 | 1.4.32 (2026-11-11) | 1.4.32 | up to date |
| typescript | 7.0.2 | 7.0.2 (2026-07-08) | 7.0.2 | up to date |
| zod | 4.6.7 | 4.6.7 (2026-10-12) | 4.6.7 | up to date |
<!-- versions:end -->

## Layout

```
src/
  index.ts            entry: env, database, listen
  app.ts              createApp: services and modules
  env.ts              environment schema
  modules/
    notes/            index.ts routes, service.ts logic, model.ts zod
    chat/
  http/problem.ts     RFC 9457 error responses
  lib/                errors, text
  db/                 Drizzle schema, client, migrator
  ai/                 language model selection, demo model
drizzle/              SQL migrations
scripts/              dev, migrate, openapi, check-latest, local Postgres
bench/validation/     t vs zod benchmarks
docs/design.md        product design: goals, users, data model, flows
docs/decisions/       ADRs
.claude/skills/       add-module, add-migration, add-ai-tool
```

AI agents start at [AGENTS.md](AGENTS.md).
