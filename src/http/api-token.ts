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

type AppRoute = { method: string; path: string; hooks: unknown }

type KnownRoute = { key: string; method: string; path: string; pattern: RegExp; rank: number; isProtected: boolean }

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function routePattern(path: string) {
  const body = path
    .split('/')
    .filter(Boolean)
    .map((segment) => {
      if (segment === '*') return '(?:/.*)?'
      if (segment.startsWith(':')) return segment.endsWith('?') ? '(?:/[^/]+)?' : '/[^/]+'
      return `/${escapeRegExp(segment)}`
    })
    .join('')
  return new RegExp(`^${body}/?$`)
}

function routeRank(path: string) {
  if (path.split('/').includes('*')) return 2
  return path.includes(':') ? 1 : 0
}

function methodMatches(routeMethod: string, requestMethod: string) {
  return routeMethod === requestMethod || routeMethod === 'ALL' || (requestMethod === 'HEAD' && routeMethod === 'GET')
}

const RouteDetail = z.object({ security: z.array(z.record(z.string(), z.unknown())) })

function declaresBearer(hooks: unknown) {
  const parsed = z.object({ detail: RouteDetail }).safeParse(hooks)
  return parsed.success && parsed.data.detail.security.some((requirement) => Object.hasOwn(requirement, 'bearer'))
}

const trimHeaderSpace = (text: string) => text.replace(/^[ \t]+|[ \t]+$/g, '')

export function apiToken({ tokens, perMinute, now = () => performance.now() }: ApiTokenOptions) {
  const digests = tokens.map(digest)
  const take = tokenBuckets(perMinute, now)
  const checked = new WeakSet<Request>()
  let readRoutes: (() => readonly AppRoute[]) | undefined
  let known: { count: number; routes: KnownRoute[] } = { count: -1, routes: [] }

  function knownRoutes() {
    if (!readRoutes) throw new Error('apiToken: call watch(app) after mounting the routes it should protect')
    const routes = readRoutes()
    if (known.count !== routes.length) {
      known = {
        count: routes.length,
        routes: routes.map(({ method, path, hooks }) => ({
          key: `${method} ${path}`,
          method,
          path,
          pattern: routePattern(path),
          rank: routeRank(path),
          isProtected: declaresBearer(hooks)
        }))
      }
    }
    return known.routes
  }

  function identify(header: string | null) {
    if (digests.length === 0) return 0
    const trimmed = trimHeaderSpace(header ?? '')
    const space = trimmed.indexOf(' ')
    const scheme = space === -1 ? trimmed : trimmed.slice(0, space)
    const token = space === -1 ? '' : trimHeaderSpace(trimmed.slice(space + 1))
    if (scheme.toLowerCase() !== 'bearer' || token === '') return undefined
    const given = digest(token)
    const matches = digests.map((candidate) => timingSafeEqual(candidate, given))
    const index = matches.indexOf(true)
    return index === -1 ? undefined : index
  }

  function check(request: Request, route: KnownRoute) {
    checked.add(request)
    const caller = identify(request.headers.get('authorization'))
    if (caller === undefined) return unauthorized()
    const result = take(`${route.key}#${caller}`)
    return result.allowed ? undefined : tooManyRequests(result.retryAfterSeconds)
  }

  function routeForRequest(request: Request) {
    const { pathname } = new URL(request.url)
    return knownRoutes()
      .filter((route) => methodMatches(route.method, request.method) && route.pattern.test(pathname))
      .sort((a, b) => a.rank - b.rank)[0]
  }

  const plugin = new Elysia({ name: 'api-token' })
    .model({ AccessProblem })
    .error({ AccessDenied })
    .onError({ as: 'global' }, ({ code, error }) => (code === 'AccessDenied' ? error.response : undefined))
    .onRequest(({ request }) => {
      const route = routeForRequest(request)
      return route?.isProtected ? check(request, route) : undefined
    })
    .onTransform({ as: 'global' }, ({ request, route }) => {
      if (checked.has(request)) return
      const matched = knownRoutes().find(
        (candidate) => candidate.path === route && methodMatches(candidate.method, request.method)
      )
      if (!matched?.isProtected) return
      const denied = check(request, matched)
      if (denied) throw new AccessDenied(denied)
    })

  return {
    plugin,
    watch(app: { routes: readonly AppRoute[] }) {
      readRoutes = () => app.routes
    }
  }
}
