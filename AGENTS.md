# AGENTS.md

Bun + Elysia API template. Postgres through Drizzle, zod for every schema, OpenAPI as the frontend contract, AI SDK for chat.

## Map

| Path | What lives there |
|---|---|
| `src/index.ts` | Reads the environment, opens the database, listens. Nothing else reads `process.env`. |
| `src/app.ts` | `createApp({ db, model, docs, access })`: builds services and mounts modules. Tests call it directly. |
| `src/env.ts` | zod schema for every environment variable. |
| `src/modules/<feature>/index.ts` | Elysia routes for one feature. The only module file that may import Elysia. |
| `src/modules/<feature>/service.ts` | Business logic and database access. No Elysia, no HTTP. |
| `src/modules/<feature>/model.ts` | zod schemas and inferred types. No Elysia. |
| `src/modules/notes/` | Example CRUD module. |
| `src/modules/chat/` | Example AI module: streaming chat with one tool. |
| `src/http/problem.ts` | Turns every error into an RFC 9457 problem response. |
| `src/http/body-limit.ts`, `json-only.ts` | 413 for bodies over 1 MB, 415 for bodies that are not JSON. |
| `src/http/api-token.ts` | Bearer token check and per-token, per-route rate limit for every route whose OpenAPI `detail` declares `bearer`. Same contract as go-template. |
| `src/lib/errors.ts` | `AppError` and the table of problem kinds. Services throw these. |
| `src/db/schema.ts` | Drizzle tables. `drizzle/` holds the generated SQL migrations. |
| `src/ai/` | Picks the language model from `AI_PROVIDER`. `demo-model.ts` is demo-only. |
| `scripts/` | dev server, migrations, OpenAPI export, `check:latest`, local Postgres. |
| `test/` | Test helpers, lint rule tests, OpenAPI tests. Module tests sit next to the module. |
| `docs/design.md` | What the product is, who it is for, and how it runs. |
| `docs/decisions/` | Why each choice was made, with sources and measured numbers. |
| `.claude/skills/` | Step-by-step procedures for common changes. |

## Rules

- No comments in code. If code needs a comment, rename or extract until it does not. A decision goes in `docs/decisions/`. Tool directives (`biome-ignore`, `@ts-expect-error`) are not comments.
- No `any`, no `as` except `as const`. Parse unknown data with zod. Lint catches explicit `any` and every `as`; it cannot see the implicit `any` that `JSON.parse` and `response.json()` return, so parse those with zod.
- `service.ts` and `model.ts` never import `elysia`, `elysia/*`, `@elysia/*` or `src/http/`. Lint enforces it.
- Build text fields with `text(label)` from `src/lib/text.ts`; Postgres rejects the NUL character it filters out.
- Services throw `AppError(kind, detail)`; they never choose a status code. Write `detail` as a sentence the API caller can act on.
- No database mocks. Tests use `createTestDatabase()` from `scripts/local-postgres.ts`, which is real Postgres (PGlite) over the wire.
- Tests never call a paid AI API. Use `MockLanguageModelV4` from `ai/test`.
- A route that spends money (AI, paid APIs) declares the bearer requirement: `security: [...apiTokenDocs.security]` in its `detail`, and `...apiTokenDocs.responses` inside `detail.responses`, as `src/modules/chat/index.ts` does. `createApp` enforces the token and the rate limit on every route that declares it, so the docs and the check cannot drift apart.
- After changing a route, run `bun run openapi` and commit `openapi.json`.
- A change to a flow, an entity, or a boundary updates `docs/design.md` in the same commit.
- Add dependencies with `bun add`. Do not add `trustedDependencies` or lower `minimumReleaseAge` without an ADR.

## Commands

| Command | Does |
|---|---|
| `bun run dev` | API on `PORT` (default 3000) with watch. Without `DATABASE_URL`, starts a local PGlite in `.data/pglite`. |
| `bun run check` | typecheck, lint, test, audit, OpenAPI drift. Must pass before a commit. |
| `bun run format` | Apply Biome formatting and safe fixes. |
| `bun run db:generate` | Write a migration from `src/db/schema.ts`. |
| `bun run openapi` | Rewrite `openapi.json`. |
| `bun run check:latest` | Show which dependencies are behind npm. |

## Skills

- `.claude/skills/add-module/SKILL.md`: a new feature module with CRUD routes and tests.
- `.claude/skills/add-migration/SKILL.md`: change a table and ship the migration.
- `.claude/skills/add-ai-tool/SKILL.md`: give the chat assistant a new tool.
