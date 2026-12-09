# 0002. zod 4 for validation, not Elysia's `t`

Date: 2026-12-10. Status: accepted.

## Decision

Request and response schemas are zod 4 (`zod@4.6.7`). Elysia accepts them through Standard Schema, so routes pass zod schemas directly to `body`, `query`, `params` and `response`.

Why zod: the AI SDK tool schemas and the MCP SDK already take zod, and the frontend uses zod. One schema library across the stack.

## Benchmark: t vs zod on the same endpoint

`bench/validation/server.ts` builds the same `POST /notes` route twice. One validates the body and the response with Elysia `t` (TypeBox), the other with zod. No database, so validation is as large a share of the request as it can be.

Machine: Apple M4, 10 cores, Bun 1.4.4. Load average 3.8 during the run (owner's laptop, not idle), so the two sides were interleaved.

Command: `PORT=4104 bun run bench:validation` (6 rounds, A/B order alternating, 10 s each, 64 connections, autocannon 9.0.0). Every round checked that a valid body returns 200, an invalid one returns 422, and that no request failed.

| Schema | req/s median (range) | p99 ms | `app.handle` µs per request, median (range) |
|---|---|---|---|
| Elysia t (TypeBox) | 56,685 (48,973 to 60,115) | 2 | 2.68 (2.41 to 3.28) |
| zod 4 | 60,149 (38,373 to 61,830) | 3 | 1.97 (1.61 to 2.38) |

Raw validator cost, `bun run bench:validators` (1,024 distinct payloads, one in seven invalid, results counted so the work cannot be skipped):

| Validator | ns per call, median of 7 runs (range) |
|---|---|
| TypeBox compiled `Check` | 5.8 (5.6 to 7.2) |
| zod 4 `safeParse` | 485.3 (472.7 to 504.8) |

## What the numbers say

- Over HTTP there is no measurable difference. The gap between the medians is smaller than the run-to-run range of either side. The limiter is CPU on both ends: `ps` sampled mid-run showed the server and the load generator each at 96 to 102% of one core, so the load generator saturates as early as the server.
- In process, without the network, the zod route is 0.7 µs faster per request. Raw zod validation is about 0.5 µs slower than TypeBox per call, so the rest of Elysia's TypeBox path (defaults and clean-up it applies around `t` schemas) costs more than zod itself. That cause is a guess; it was not profiled.
- Validation is at most about 3% of a request: 0.5 µs out of the 16.7 µs a single core spends per request at 60,000 req/s. A real route adds a database round trip that is 100 times larger.

zod does not lower req/s in a way that shows up, so the brief's stop condition did not trigger.

## Caveats

- One laptop under background load. Rerun the commands before quoting the numbers elsewhere.
- The validators bench compares a boolean check with a parse that builds error objects. The HTTP and `app.handle` numbers compare what a route actually does.
