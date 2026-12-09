---
name: add-module
description: Add a feature module (routes, service, zod model, table, tests) to this Bun + Elysia API. Use when asked for a new resource, endpoint group or CRUD feature.
---

# Add a module

Copy the shape of `src/modules/notes/`. Replace `<feature>` with a plural noun such as `projects`.

1. Table. Add it to `src/db/schema.ts`, then follow `.claude/skills/add-migration/SKILL.md`.
2. Model, `src/modules/<feature>/model.ts`. zod only, no Elysia.
   - Request schemas use `z.strictObject` so misspelled fields are rejected.
   - Give every limit a message the caller can act on: `.min(1, 'Name cannot be empty')`.
   - List queries take `cursor` and `limit` and return `{ items, nextCursor? }`, as `NoteModel.listQuery` and `NoteList` do. Order by a UUIDv7 `id` so the cursor is the last id ([0007](../../../docs/decisions/0007-errors-and-pagination.md#pagination)).
   - Response timestamps are `z.iso.datetime()` strings.
   - Export the schemas as one object and a type map: `export type <Feature>Model = { [K in keyof typeof <Feature>Model]: z.infer<...> }`.
3. Service, `src/modules/<feature>/service.ts`. No Elysia, no `src/http`.
   - `export function create<Feature>Service(db: Database) { return { list, get, create, update, remove } }`.
   - Map database rows to the response shape in one `to<Item>(row)` function.
   - Missing row: `throw new AppError('not_found', '<sentence naming what was not found>')`. Need a new kind? Add it to `problemKinds` in `src/lib/errors.ts`.
4. Routes, `src/modules/<feature>/index.ts`.
   - `export const <feature>Module = (service: <Feature>Service) => new Elysia({ prefix: '/<feature>', tags: ['<Feature>'] })`.
   - `.use(problemDetails)` and `.model({ ... })` for response shapes, then reference them by name in `response`.
   - Routes with a body set `parse: 'json'`. The server refuses other content types with a 415, and without it `openapi.json` would also list form and multipart bodies. `test/openapi.test.ts` fails when a route forgets.
   - Routes without a JSON body (204, streams) use `detail.responses` with `problemRef(...)` instead of `response`.
5. Wire it in `src/app.ts`: build the service from `db`, then `.use(<feature>Module(service))`.
6. Tests, `src/modules/<feature>/<feature>.test.ts`. Start from `notes.test.ts`:
   - `createTestDatabase()` once per file, `truncate` in `beforeEach`.
   - Happy path for each route, then the bad inputs: empty, too long, wrong type, unknown field, malformed JSON, non-UUID id, missing id, and every query limit.
   - Parse responses with the module's zod schemas instead of casting.
7. `bun run openapi`, then `bun run check`. Commit the new `openapi.json`.
