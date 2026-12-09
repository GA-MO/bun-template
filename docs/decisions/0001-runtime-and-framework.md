# 0001. Bun and Elysia 1.4

Date: 2026-12-10. Status: accepted.

## Decision

- Runtime: Bun, latest stable. `package.json` pins `packageManager: bun@1.4.5` and `engines.bun >=1.4.4`.
- HTTP framework: Elysia `1.4.32`, the npm `latest` tag on 2026-12-10.
- Plugins come from the `@elysia/*` scope, as the docs install them (`bun add @elysia/openapi`, [OpenAPI pattern](https://elysiajs.com/patterns/openapi.html)). `@elysia/openapi@1.4.17` and the older `@elysiajs/openapi@1.4.17` are the same release under two names.

## Rejected

- Elysia 2.0. On 2026-12-10 npm had `2.0.0-rc.7` (tag `rc`) and `2.0.0-beta.32` (tag `next`). A template starts from stable releases. `bun run check:latest` shows when 2.0 moves to `latest`.
- Eden Treaty. The frontend contract is OpenAPI and `openapi-typescript` ([0003](0003-openapi-contract.md)), so the client does not depend on Elysia types.

## Evidence

- Versions and tags from `https://registry.npmjs.org/elysia` and `https://registry.npmjs.org/@elysia/openapi`, read 2026-12-10.
- Owner decision: Elysia for the Bun base (gamo note `2026-12-09-living-templates.md`, Backend section).
