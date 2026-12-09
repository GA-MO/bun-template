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

type KnownRoute = { key: string; method: string; path: string; pattern: RegExp; isProtected: boolean }

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function routePattern(path: string) {
  const body = path
    .split('/')
    .filter(Boolean)
    .map((segment) => {
      if (segment.startsWith(':')) return segment.endsWith('?') ? '(?:/[^/]+)?' : '/[^/]+'
      return `/${segment.split('*').map(escapeRegExp).join('.*')}`
    })
    .join('')
  return new RegExp(`^${body.replace(/\/\.\*$/, '(?:/.*)?')}/?$`)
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
  const described = new WeakMap<AppRoute, KnownRoute>()

  function describe(route: AppRoute) {
    const cached = described.get(route)
    if (cached) return cached
    const fresh = {
      key: `${route.method} ${route.path}`,
      method: route.method,
      path: route.path,
      pattern: routePattern(route.path),
      isProtected: declaresBearer(route.hooks)
    }
    described.set(route, fresh)
    return fresh
  }

  const protectedRoutes = (routes: readonly AppRoute[]) => routes.map(describe).filter((route) => route.isProtected)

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

  function protectedRouteFor(request: Request, routes: readonly AppRoute[]) {
    const { pathname } = new URL(request.url)
    const candidates = protectedRoutes(routes).filter(
      (route) => methodMatches(route.method, request.method) && route.pattern.test(pathname)
    )
    return candidates.find((route) => route.method === request.method) ?? candidates[0]
  }

  const plugin = new Elysia({ name: 'api-token' })
    .model({ AccessProblem })
    .error({ AccessDenied })
    .onError({ as: 'global' }, ({ code, error }) => (code === 'AccessDenied' ? error.response : undefined))
    .onRequest(({ request }) => {
      if (!readRoutes) {
        console.error('apiToken: call watch(app) after mounting the routes it should protect')
        return new Response('Server misconfigured', { status: 500 })
      }
      const route = protectedRouteFor(request, readRoutes())
      return route ? check(request, route) : undefined
    })
    .onTransform({ as: 'global' }, ({ request, route }) => {
      if (checked.has(request) || !readRoutes) return
      const candidates = protectedRoutes(readRoutes()).filter(
        (candidate) => candidate.path === route && methodMatches(candidate.method, request.method)
      )
      const matched = candidates.find((candidate) => candidate.method === request.method) ?? candidates[0]
      if (!matched) return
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
