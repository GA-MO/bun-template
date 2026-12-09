# 0012. Access to /chat: API tokens and a per-token rate limit

Date: 2026-12-10. Status: accepted.

## Context

`/chat` spends money on every request once `AI_PROVIDER=openrouter` is set. Shipped open, a template copied into a new project would leave a paid endpoint on the internet. The template needs a gate that works on day one, costs nothing to run, and can be swapped for a real login later.

go-template solved the same problem first: [go-template ADR 0011](https://github.com/GA-MO/go-template/blob/main/docs/decisions/0011-api-tokens-and-rate-limit.md). This template follows that contract to the letter, so a frontend can switch between the two backends without changing its auth or retry code.

## Decision

`src/http/api-token.ts` exports `apiToken({ tokens, perMinute })`. `createApp` mounts its plugin first, before the body limit and the JSON check, and then calls `watch(app)`. From then on the guard reads `app.routes` live, so routes added later count too. Every route whose OpenAPI `detail.security` lists `bearer` is protected. Open routes stay open unless their path overlaps a protected one (see below). A route declares it by spreading `apiTokenDocs` into its `detail`, as `/chat` does. A route therefore cannot document the security scheme without enforcing it, as with go-template's `guard.protect`. A guard that was never given `watch(app)` answers every request with a 500 problem document instead of letting it through, and logs why on the server.

## Contract

| Case | Response |
|---|---|
| No `Authorization` header, a scheme other than `Bearer`, an empty token, or a token not in `API_TOKENS` | 401 `application/problem+json`, `WWW-Authenticate: Bearer realm="api"`, body exactly `{"title":"Unauthorized","status":401,"detail":"Send a valid API token in the Authorization header as Bearer <token>."}`. Same body for every case; it never contains a token. |
| More than the limit for this token on this route | 429 `application/problem+json`, `Retry-After: N`, body exactly `{"title":"Too Many Requests","status":429,"detail":"Too many requests. Try again in N seconds."}`. N is whole seconds until one request fits, rounded up, at least 1. |
| `API_TOKENS` empty and `NODE_ENV=production` | The server does not start: `API_TOKENS: Required in production: a comma-separated list of tokens, for example from openssl rand -hex 32`. |
| `API_TOKENS` empty otherwise | No token needed. One warning at startup. The rate limit still applies, with all callers sharing one bucket per route. |

The 401 and 429 bodies have only `title`, `status` and `detail`, because that is what go-template's Huma writes. Every other error has the same shape, plus `errors` for a 422 ([0007](0007-errors-and-pagination.md#errors)), so all of them are documented as the one `Problem` schema.

Order, first failure answers:

1. Token: 401. This runs in `onRequest`, before body size (413), content type (415), JSON parsing (400) and schema validation (422), so a caller without a token always gets 401 whatever its body.
2. Rate limit: 429.
3. Everything the route does: 413, 415, 400, 422, 503.

Every request that passes the token check uses one request from the bucket, whatever its outcome. A 401 or a 429 uses nothing.

Each protected route has its own buckets, keyed by method, route path and token. A token's requests to `/chat` do not count against another protected route.

`API_TOKENS` parsing (`src/env.ts`):

- Comma-separated. Spaces around each entry are trimmed, empty entries are skipped, and duplicates count once.
- Every entry is at least 16 characters of printable ASCII with no spaces or tabs. Otherwise startup fails and names the entry by its position in the list, never by value: `API_TOKENS: Entry 3 is shorter than 16 characters, generate one with openssl rand -hex 32`.

Header parsing: spaces and tabs around the header are trimmed, the scheme is everything before the first space and is case-insensitive (`bearer` works), and the token is the rest, trimmed of spaces and tabs. Only a space separates them, so `Bearer<TAB>token` is a 401. Other whitespace, such as a no-break space, stays part of the token, so the token does not match and the answer is 401, as in go-template.

`CHAT_RATE_LIMIT` is a whole number of requests per minute from 1 to 10000, default 10. Each token starts with a full bucket and regains one request every `60 / CHAT_RATE_LIMIT` seconds.

## Why the check runs in onRequest

Elysia runs `onRequest` before routing and parsing; everything route-scoped runs after the body is parsed ([lifecycle](https://elysiajs.com/essential/life-cycle)). A route-scoped hook cannot answer 401 before a 400 for broken JSON: a scoped `onTransform` runs after parsing, and a scoped `onParse` runs before the parser but Elysia 1.4.32 wraps anything it throws in a `ParseError`, so the caller would get 400.

`onRequest` does not know which route Elysia will pick, and copying Elysia's choice exactly (method trees, segment-by-segment priority, Bun's native router under `listen`) failed review twice. So the guard does not pick a route. It asks for a token whenever **any** protected route could answer the request:

- The method is compatible: the same method, a route registered with `.all()`, or HEAD on a GET route.
- The path matches the route's pattern: `:param` is one segment, `:param?` is zero or one, `*` is any rest of the path, and a trailing slash is allowed, because Elysia routes `/chat/` to `/chat`.

The guard reads `app.routes` on every request, keyed by route object, so routes added or replaced after `watch(app)` count too. In case a request reaches a protected route in a form the patterns miss, a global `onTransform` checks again, using the route template Elysia actually matched and the same any-match rule. It runs only for requests the first check did not see, so no request is counted twice. `src/http/api-token.test.ts` covers each of these cases, including the overlapping routes that broke the first two versions and a non-ASCII path that only the `onTransform` check catches.

Two consequences of failing closed:

- An open route that overlaps a protected pattern also needs a token. With `/b/:id` protected, an open `/b/special` answers 401 without one. Give paid routes their own path prefix.
- The patterns are compared with the normalized, percent-encoded path from `new URL()`, while Elysia routes on the raw path. Two forms therefore fall through to the `onTransform` check: a protected static path with non-ASCII characters, and a parameter whose value is a dot segment (`/a/..`, `/a/%2e`). Both still answer 401 without a token, but a broken body there answers 400 first. Keep protected paths ASCII.
- When two protected routes overlap, a request is charged to the route with the exact method, else the first registered, which may not be the one Elysia runs. Overlapping protected routes can then let a token past one route's limit. Do not overlap protected paths.

## Why the default is 10 per minute

The same default as go-template. A person chatting sends a message every few seconds at most, so 10 covers a quick burst of follow-ups. One request here runs at most 5 model steps (`isStepCount(5)`, ADR 0010), so 10 caps one token at 50 model calls a minute. Raise it for server-to-server callers.

## Cost

Measured with `app.handle` on `/chat` with AI off (503): 6 rounds of 20,000 requests per setup, order alternating each round, after a 5,000-request warm-up. Bun 1.4.4 on an Apple M4, 1-minute load average 3.28 before and after.

| Configured tokens | µs per request, median (range) |
|---|---|
| 0 (no token check; route matching and the shared bucket still run) | 4.39 (3.40 to 5.11) |
| 1 | 5.45 (3.98 to 6.46) |
| 10 | 4.46 (4.27 to 6.52) |
| 100 | 5.89 (5.44 to 9.61) |

From 0 to 100 tokens the median rises by 1.5 µs, and those two ranges do not overlap, so that cost is real; the 1- and 10-token rows overlap the 0-token row. Either way it is noise against a request that takes seconds once a model answers. The 0-token row is not a baseline without the guard: route matching and the bucket run in every row.

## Limits

- **One process only.** Buckets live in process memory. Two instances behind a load balancer each allow the full rate, and a restart refills every bucket. For more than one instance, move the limit to Redis (a shared bucket per token and route) or to the gateway in front (Cloudflare, an API gateway, nginx `limit_req`), and keep the same 429 and `Retry-After` contract.
- **Tokens rotate by restart.** Add the new token, deploy, move callers, remove the old one, deploy again.
- **A token identifies a caller, not a person.** Every user behind one frontend shares its token and bucket.
- **Never ship a token to a browser.** Browser apps call their own server, which adds the token.
- **Requests with a bad token are not rate limited.** They cost one hash and never reach the model. Tokens of 32 random hex characters make guessing impractical; limit by IP at the edge for a public deployment.
- The bucket map holds at most one entry per token per protected route, so it cannot grow from outside traffic.

## Why no user login in the template

- Login differs per product: a hosted provider (Clerk, Auth0, Supabase), a client's SSO, sessions in Postgres, or the frontend framework's own auth. Each changes the schema, the routes and the frontend. A template that picks one is wrong for most projects and costs more to remove than to add.
- What every project needs on day one is that the paid endpoint is not open. A bearer token does that with two environment variables and one file, and stays useful for service-to-service calls after a project adds login.
- When a project adds login, replace `identify` in `api-token.ts` with a session lookup and key the buckets by user id. The routes, the 401 and 429 bodies, and the OpenAPI security entry stay as they are.
