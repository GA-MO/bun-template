# 0012. Access to /chat: API tokens and a per-token rate limit

Date: 2026-12-10. Status: accepted.

## Context

`/chat` spends money on every request once `AI_PROVIDER=openrouter` is set. Shipped open, a template copied into a new project would leave a paid endpoint on the internet. The template needs a gate that works on day one, costs nothing to run, and can be swapped for a real login later.

## Decision

`src/http/api-token.ts` exports `apiToken({ tokens, perMinute })`, an Elysia plugin. `createApp` builds it once from `API_TOKENS` and `CHAT_RATE_LIMIT` and passes it to `chatModule`, which `.use()`s it. Any other module can take the same instance.

## Contract

go-template is meant to implement the same contract, so a frontend works against either backend. Change both when this table changes.

| Part | Rule |
|---|---|
| Header | `Authorization: Bearer <token>`. The scheme is case-insensitive, one or more spaces before the token, no spaces inside it. |
| `API_TOKENS` | Comma-separated. Each entry is trimmed; empty entries and duplicates are dropped. Each token is 16+ printable ASCII characters with no spaces. A rejected token is never printed. |
| Comparison | SHA-256 of the sent token against SHA-256 of every configured token, with a constant-time compare (`timingSafeEqual`), checking all tokens every time. Hashing first gives equal-length inputs, so the token's length does not leak. |
| Missing or malformed header | 401 problem, `detail: "Send an Authorization: Bearer <token> header."`, `WWW-Authenticate: Bearer`. |
| Unknown token | 401 problem, `detail: "The API token is not valid."`, `WWW-Authenticate: Bearer error="invalid_token"` ([RFC 6750 §3](https://www.rfc-editor.org/rfc/rfc6750#section-3)). The response never names a configured token. |
| Rate limit | Token bucket per configured token, in memory. Capacity `CHAT_RATE_LIMIT`, refilled at `CHAT_RATE_LIMIT` per minute, so a token can burst the full amount and then gets one request every `60 / CHAT_RATE_LIMIT` seconds. |
| Over the limit | 429 problem, `detail: "This token sent too many requests. Try again in N s."`, `Retry-After: N`, where N is the whole seconds until one request is available again, at least 1 ([RFC 9110 §10.2.3](https://www.rfc-editor.org/rfc/rfc9110#section-10.2.3)). |
| Order | Token check, then rate limit, then body validation. A request without a valid token gets 401 even when its body is invalid, and a 401 does not spend from any bucket. |
| Production | `NODE_ENV=production` with no tokens fails at startup: `API_TOKENS: Set API_TOKENS to one or more comma-separated tokens. Production refuses to start without them.` |
| Development | No tokens means no token check, one warning at startup, and one shared bucket for all callers. |
| OpenAPI | `components.securitySchemes.apiToken` (`http`, `bearer`), `security: [{ apiToken: [] }]` on the route, and 401 and 429 responses, with `Retry-After` on the 429. |

## Why the default is 20 per minute

A person chatting sends a message every 10 seconds at the fastest, which is 6 a minute. 20 leaves room for regenerate clicks and client retries, and a burst of 20 covers a page that replays a few turns. It also caps a leaked token at 1,200 requests an hour, and each request runs at most 5 model steps (`isStepCount(5)` in ADR 0010). Raise it for server-to-server callers; lower it when the model is expensive.

## Why the token check runs in `onTransform`

Elysia runs parse, then transform, then schema validation, then `beforeHandle` ([lifecycle](https://elysiajs.com/essential/life-cycle)). A scoped `onTransform` runs before validation, so a stranger cannot probe the body schema through 422 answers. It also applies only to the module that uses the plugin; `src/http/api-token.test.ts` checks that `/notes` stays open. One limit: JSON parsing runs before transform, so malformed JSON without a token gets the 400 parse problem instead of 401. That reveals nothing about the API, and the 1 MB body limit (ADR 0007) runs even earlier.

## Cost

Measured with `app.handle` on `/chat` with AI off (503), median of 5 runs of 20,000 requests, Bun 1.4.4 on an Apple M4:

| Setup | µs per request |
|---|---|
| No tokens | 6.37 |
| 1 token | 8.63 |
| 10 tokens | 20.92 |

About 1.3 µs per configured token for the constant-time compare. A chat request takes seconds, so this is noise. A deployment with hundreds of tokens should move to a gateway or a keyed lookup.

## Limits

- **One process only.** Buckets live in the process memory. Two instances behind a load balancer each allow the full rate, and a restart refills every bucket. For more than one instance, move the limit to Redis (a shared bucket per token) or to the gateway in front (Cloudflare, an API gateway, nginx `limit_req`).
- **Tokens are static.** Changing `API_TOKENS` needs a restart. There is no per-token name, scope or expiry.
- **Requests with a bad token are not rate limited.** They cost one hash and never reach the model. Tokens of 32+ random characters make guessing impractical, but a public deployment should still limit by IP at the edge.
- The map holds one entry per configured token, so it cannot grow from outside. Limiting by IP instead would need eviction, and IPs behind a proxy are not reliable without trusting `X-Forwarded-For`.

## Why no user login in the template

- Login differs per product: sessions or JWTs, OAuth providers, hosted services (Clerk, WorkOS), libraries (Better Auth). Any choice here would be removed by half the projects that copy the template.
- Login brings tables, email, password reset and CSRF handling that a backend for one frontend or one AI agent may not need.
- What every project needs on day one is that the paid endpoint is not open. A bearer token does that with two environment variables and one file.
- When a project adds login, replace the token check inside `apiToken` with a session lookup and key the buckets by user id. The routes, the 401 and 429 problems, and the OpenAPI security entry stay as they are.
