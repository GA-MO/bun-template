# 0008. Biome for lint and format

Date: 2026-12-10. Status: accepted.

## Decision

`@biomejs/biome@2.6.9` does both lint and format: one dependency, one config (`biome.json`). `bun run lint` runs `biome check .` and `bun run format` applies fixes.

Rules this repo adds on top of Biome's recommended set:

- `noExplicitAny`, `noNonNullAssertion`, `noTsIgnore` as errors.
- `noRestrictedImports` on `service.ts` and `model.ts` ([0006](0006-module-layout.md)).
- `lint/no-type-assertion.grit`, a Biome Grit plugin that fails on `x as T` and `<T>x` and allows `as const`. Biome has no built-in rule for this.
- `useLiteralKeys` is off because TypeScript's `noPropertyAccessFromIndexSignature` requires `env['KEY']` for index signatures.

## Options measured on 2026-12-10

Same 21 source files, same three rules (layer import rule, ban on `as`, no `any`). Times are the median of 7 runs on the owner's laptop.

| Toolchain | Runs with TypeScript 7 | Ban on `as` | Wall time | Install |
|---|---|---|---|---|
| Biome 2.6.9 | yes | Grit plugin, tested in `test/lint-rules.test.ts` | 44 ms lint and format check | 1 package plus its binary, 85 MB |
| oxlint 1.96.0 and oxfmt 0.81.0 | yes | built in (`typescript/consistent-type-assertions`) | 33 ms lint plus 91 ms format check | 10 packages, 53 MB |
| ESLint 10.16.0, typescript-eslint 8.74.0, Prettier 3.10.1 | no | built in | did not run | 105 packages, 63 MB |

- typescript-eslint stops at load: `typescript-eslint does not support TS 7.0`. Its peer range is `typescript >=4.8.4 <6.1.0`, and its tracking issue is typescript-eslint/typescript-eslint#10940.
- oxlint works and has the assertion rule built in, but needs a second tool for formatting, and oxfmt is still 0.x.
- Biome is one tool that is already 2.x, and it is fast enough that speed does not decide.

Revisit when typescript-eslint supports TypeScript 7 (for type-aware rules like `no-floating-promises`) or when oxfmt reaches 1.0.
