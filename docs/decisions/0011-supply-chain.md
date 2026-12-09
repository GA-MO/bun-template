# 0011. Supply chain

Date: 2026-12-10. Status: accepted.

## Decision

| Control | Where | Source |
|---|---|---|
| No dependency install scripts | `"trustedDependencies": []` in `package.json` | [Bun lifecycle scripts](https://bun.com/docs/pm/lifecycle): an empty list also turns off Bun's built-in allow list |
| 7-day minimum release age | `minimumReleaseAge = 604800` in `bunfig.toml` | [Bun install, minimum release age](https://bun.com/docs/pm/cli/install#minimum-release-age) |
| Exact versions | `exact = true` in `bunfig.toml`, and every version in `package.json` is pinned | |
| Known vulnerabilities | `bun run audit`, part of `bun run check` | [bun audit](https://bun.com/docs/pm/cli/audit) |
| Staleness | `bun run check:latest` | `scripts/check-latest.ts` |

## Evidence the controls work

- The age gate held back `ai`: `bun add ai` on 2026-12-10 installed `7.0.187` while npm `latest` was `7.1.3`, published the day before.
- `bun install` reported `Blocked 3 postinstalls` (three copies of esbuild pulled in by drizzle-kit). drizzle-kit still generates migrations without them, because esbuild ships its binary as an optional dependency.

## Audit exception

`bun run audit` ignores GHSA-67mh-4wv8-2f99 (moderate): esbuild up to 0.24.2 lets any website read responses from esbuild's development server. The vulnerable copy is `esbuild@0.18.20`, reached only through `drizzle-kit@0.31.11 > @esbuild-kit/esm-loader > @esbuild-kit/core-utils`. drizzle-kit uses esbuild to load TypeScript config and schema files. It never starts esbuild's server, which is the vulnerable part. It is a dev dependency, so production is not affected: `bun audit --prod` reports no vulnerabilities. Remove the `--ignore` once drizzle-kit stops depending on `@esbuild-kit/esm-loader`.

## check:latest

`bun run check:latest` asks registry.npmjs.org about Bun and every dependency and prints a table: installed version, npm `latest` with its publish date, the newest version the age gate allows, and a status. `bun run check:latest -- --write` also replaces the table in `README.md` between the `versions:begin` and `versions:end` markers.
