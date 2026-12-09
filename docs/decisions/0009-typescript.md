# 0009. TypeScript 7 at its strictest

Date: 2026-12-10. Status: accepted.

## Decision

`typescript@7.0.2` (npm `latest`, the native compiler). `tsconfig.json` turns on `strict` plus `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature`, `noImplicitOverride`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noUnusedLocals`, `noUnusedParameters`, `verbatimModuleSyntax`, `isolatedModules` and `erasableSyntaxOnly`.

- No `any`: Biome `noExplicitAny` is an error.
- No `as` except `as const`: the Grit rule in [0008](0008-lint-and-format.md).
- External data is parsed with zod at the boundary: the environment in `src/env.ts`, request bodies in each `model.ts`, tool inputs in the chat model, and HTTP responses in tests.

`skipLibCheck` stays on. Dependency `.d.ts` files are not this repo's to fix.

## Cost

TypeScript 7 has no compiler JavaScript API. Tools that load it fail: typescript-eslint ([0008](0008-lint-and-format.md)) and openapi-typescript ([0003](0003-openapi-contract.md)). Both have a workaround that does not need TypeScript 5 in this repo.
