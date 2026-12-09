# Decisions

One file per choice. Each names what was chosen, what was rejected, and the evidence: a link to the source that was read, or a number measured in this repo with the command that reproduces it.

| ADR | Decision |
|---|---|
| [0001](0001-runtime-and-framework.md) | Bun and Elysia 1.4, plugins from the `@elysia/*` scope |
| [0002](0002-zod-for-validation.md) | zod 4 through Standard Schema, with the t vs zod benchmark |
| [0003](0003-openapi-contract.md) | Committed `openapi.json`, drift check, docs off in production |
| [0004](0004-database.md) | Postgres, Drizzle 0.45 stable, Bun.SQL driver |
| [0005](0005-tests-on-pglite.md) | Tests on PGlite over the Postgres wire protocol, no Docker, no mocks |
| [0006](0006-module-layout.md) | `src/modules/<feature>/{index,service,model}.ts`, layer rule enforced by lint |
| [0007](0007-errors-and-pagination.md) | RFC 9457 problem details and page-based pagination |
| [0008](0008-lint-and-format.md) | Biome for lint and format, with a Grit rule that bans `as` |
| [0009](0009-typescript.md) | TypeScript 7 at its strictest |
| [0010](0010-ai.md) | AI SDK 7 with the OpenRouter provider, tested with the SDK mock model |
| [0011](0011-supply-chain.md) | No install scripts, 7-day release age, exact pins, audit, `check:latest` |
| [0012](0012-chat-access.md) | Bearer tokens from `API_TOKENS` and a per-token rate limit on `/chat`, no user login |
