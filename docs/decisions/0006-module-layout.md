# 0006. Feature modules with a framework-free service

Date: 2026-12-10. Status: accepted.

## Decision

Each feature is a folder under `src/modules/`, following the [Elysia best practice](https://elysiajs.com/essential/best-practice.html) layout:

| File | Owns | May import Elysia |
|---|---|---|
| `index.ts` | Routes, status codes, OpenAPI detail. One Elysia instance per module. | yes |
| `service.ts` | Business logic and database access. | no |
| `model.ts` | zod schemas and the types inferred from them. | no |

`biome.json` enforces the right-hand column with `noRestrictedImports` on `src/modules/*/service.ts` and `src/modules/*/model.ts`. Importing `elysia`, an `elysia/*` subpath, any `@elysia/*` package, or `src/http/*` fails `bun run lint` with a message that says where the code belongs. `test/lint-rules.test.ts` runs Biome on probe files to prove the rule fails and passes when it should.

## Differences from the Elysia guide

- The guide's service throws `status(400, ...)` from `elysia`. Here the service throws `AppError` from `src/lib/errors.ts`, and `src/http/problem.ts` turns it into an HTTP response. That keeps the service free of the framework, which the lint rule requires.
- The guide's services are `abstract class` with static methods. Here a service is a factory, `createNotesService(db)`, so tests pass a real database built for that test instead of a global one. The consumer depends on the factory's return type (`NotesService`), the "interface at the consumer" rule from the backend decision.
- `src/app.ts` wires modules together (`createApp({ db, model, docs, access })`) and `src/index.ts` is the only file that reads the environment and listens.
