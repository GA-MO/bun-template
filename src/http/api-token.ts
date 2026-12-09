import { createHash, timingSafeEqual } from 'node:crypto'
import { Elysia } from 'elysia'
import { z } from 'zod'

export type ApiTokenOptions = {
  tokens: readonly string[]
  perMinute: number
  now?: () => number
}

type Take = { allowed: true } | { allowed: false; retryAfterSeconds: number }

export function tokenBuckets(perMinute: number, now: () => number) {
  const refillPerMs = perMinute / 60_000
  const buckets = new Map<string, { tokens: number; at: number }>()
  return (key: string): Take => {
    const at = now()
    const previous = buckets.get(key)
    const tokens = previous ? Math.min(perMinute, previous.tokens + (at - previous.at) * refillPerMs) : perMinute
    if (tokens >= 1) {
      buckets.set(key, { tokens: tokens - 1, at })
      return { allowed: true }
    }
    buckets.set(key, { tokens, at })
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((1 - tokens) / refillPerMs / 1000)) }
  }
}

export const AccessProblem = z
  .object({ title: z.string(), status: z.number().int(), detail: z.string() })
  .meta({ description: 'Missing token or rate limit. Same body as go-template: title, status and detail only.' })

export const securityScheme = {
  bearer: {
    type: 'http',
    scheme: 'bearer',
    description: 'One of the tokens listed in the API_TOKENS environment variable.'
  }
} as const

const accessProblemRef = (description: string) => ({
  description,
  content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/AccessProblem' } } }
})

export const apiTokenDocs = {
  security: [{ bearer: [] }],
  responses: {
    401: accessProblemRef('The Authorization header is missing or the token is not valid'),
    429: {
      ...accessProblemRef('This token sent too many requests to this route'),
      headers: {
        'Retry-After': {
          description: 'Seconds to wait before the next request with this token.',
          schema: { type: 'integer' as const, minimum: 1 }
        }
      }
    }
  }
}

function accessProblem(status: 401 | 429, title: string, detail: string, headers: Record<string, string>) {
  const body: z.infer<typeof AccessProblem> = { title, status, detail }
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'content-type': 'application/problem+json' }
  })
}

const unauthorized = () =>
  accessProblem(401, 'Unauthorized', 'Send a valid API token in the Authorization header as Bearer <token>.', {
    'www-authenticate': 'Bearer realm="api"'
  })

const tooManyRequests = (seconds: number) =>
  accessProblem(429, 'Too Many Requests', `Too many requests. Try again in ${seconds} seconds.`, {
    'retry-after': String(seconds)
  })

class AccessDenied extends Error {
  readonly response: Response

  constructor(response: Response) {
    super(`Access denied with ${response.status}`)
    this.response = response
  }
}

const digest = (value: string) => createHash('sha256').update(value).digest()

function routePattern(path: string) {
  const segments = path
    .split('/')
    .map((segment) => (segment.startsWith(':') ? '[^/]+' : segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  return new RegExp(`^${segments.join('/')}/?$`)
}

const RouteDetail = z.object({ security: z.array(z.record(z.string(), z.unknown())) })

function isProtected(hooks: unknown) {
  const parsed = z.object({ detail: RouteDetail }).safeParse(hooks)
  return parsed.success && parsed.data.detail.security.some((requirement) => Object.hasOwn(requirement, 'bearer'))
}

export function apiToken({ tokens, perMinute, now = () => performance.now() }: ApiTokenOptions) {
  const digests = tokens.map(digest)
  const take = tokenBuckets(perMinute, now)
  const routes: { key: string; method: string; pattern: RegExp }[] = []
  const checked = new WeakSet<Request>()

  function identify(header: string | null) {
    if (digests.length === 0) return 0
    const trimmed = (header ?? '').trim()
    const space = trimmed.indexOf(' ')
    const scheme = space === -1 ? trimmed : trimmed.slice(0, space)
    const token = space === -1 ? '' : trimmed.slice(space + 1).trim()
    if (scheme.toLowerCase() !== 'bearer' || token === '') return undefined
    const given = digest(token)
    const matches = digests.map((known) => timingSafeEqual(known, given))
    const index = matches.indexOf(true)
    return index === -1 ? undefined : index
  }

  function check(request: Request, routeKey: string) {
    checked.add(request)
    const caller = identify(request.headers.get('authorization'))
    if (caller === undefined) return unauthorized()
    const result = take(`${routeKey}#${caller}`)
    return result.allowed ? undefined : tooManyRequests(result.retryAfterSeconds)
  }

  function routeKeyFor(request: Request) {
    const { pathname } = new URL(request.url)
    return routes.find((route) => route.method === request.method && route.pattern.test(pathname))?.key
  }

  const plugin = new Elysia({ name: 'api-token' })
    .model({ AccessProblem })
    .error({ AccessDenied })
    .onError({ as: 'global' }, ({ code, error }) => (code === 'AccessDenied' ? error.response : undefined))
    .onRequest(({ request }) => {
      const key = routeKeyFor(request)
      return key === undefined ? undefined : check(request, key)
    })
    .onTransform({ as: 'global' }, ({ request, route }) => {
      if (checked.has(request)) return
      const key = `${request.method} ${route}`
      if (!routes.some((known) => known.key === key)) return
      const denied = check(request, key)
      if (denied) throw new AccessDenied(denied)
    })

  return {
    plugin,
    protectDocumentedRoutes(appRoutes: readonly { method: string; path: string; hooks: unknown }[]) {
      for (const { method, path, hooks } of appRoutes) {
        if (isProtected(hooks)) routes.push({ key: `${method} ${path}`, method, pattern: routePattern(path) })
      }
    }
  }
}

export type ApiToken = ReturnType<typeof apiToken>
