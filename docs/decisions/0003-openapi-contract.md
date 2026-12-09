# 0003. OpenAPI is the frontend contract

Date: 2026-12-10. Status: accepted.

## Decision

- `@elysia/openapi` builds the spec from the route schemas. `src/app.ts` passes `enabled: docs`, and `src/index.ts` sets `docs` to false when `NODE_ENV=production`, so `/openapi` and `/openapi/json` return 404 in production. `src/modules/notes/notes.test.ts` checks the 404.
- `openapi.json` at the repo root is committed. `bun run openapi` rewrites it. `bun run openapi:check` (part of `bun run check`) fails with `openapi.json does not match the routes in src` when a route changes without a new spec.
- The frontend generates types from that file with `openapi-typescript`. No Eden Treaty.
- Reusable response shapes are registered with `.model()` (`Problem`, `Note`, `NoteList`) so they land in `components.schemas` and get names in the generated types.

## zod to JSON Schema: Standard JSON Schema, not `mapJsonSchema`

The Elysia docs show `openapi({ mapJsonSchema: { zod: z.toJSONSchema } })`. That mapper gets the schema without knowing whether it describes a request or a response, so it always emits the output shape. For a query field with a default, the output shape says the field is required. Measured on the earlier page-based `GET /notes`:

```json
[{ "name": "page", "in": "query", "required": true, "schema": { "default": 1, "type": "integer" } }]
```

zod 4.6 implements Standard JSON Schema (`schema['~standard'].jsonSchema.input` and `.output`). When `mapJsonSchema` is left out, `@elysia/openapi@1.4.17` calls `.input` for params, query, headers and body and `.output` for responses (`unwrapSchema` in `node_modules/@elysia/openapi/dist/openapi.mjs`). The cursor-based route gives, in part:

```json
[{ "name": "limit", "in": "query", "required": false, "schema": { "type": "integer", "minimum": 1, "maximum": 100 } }]
```

So this repo does not pass `mapJsonSchema`. `test/openapi.test.ts` fails if `cursor` or `limit` turn required again.

## Known gaps

- Elysia replaces `detail.responses` with the `response` map when a route has one. Routes with no JSON success body (`DELETE /notes/:id` returns 204, `POST /chat` streams) leave out `response` and document their statuses in `detail.responses`, pointing error bodies at `#/components/schemas/Problem`.
- Problem responses from routes with a `response` map are listed as `application/json`. The server sends `application/problem+json`. Both are JSON, and openapi-typescript types them the same way.
- `openapi-typescript@7.13.0` loads the TypeScript compiler API and declares `typescript: ^5.x` as a peer. TypeScript 7 has no such API, so the generator cannot run inside this repo. Run it with `bunx openapi-typescript openapi.json -o src/api.d.ts`; bunx installs its own TypeScript 5. Checked on 2026-12-10: the command generated `components.schemas.Problem`, optional `cursor?: string` and `limit?: number` query fields, and `nextCursor?: string` on `NoteList`.
