import { createHash, timingSafeEqual } from 'node:crypto'
import { Elysia } from 'elysia'
import { AppError } from '../lib/errors'
import { problemRef } from './problem'

export type ApiTokenOptions = {
  tokens: readonly string[]
  perMinute: number
  now?: () => number
}

type Take = { allowed: true } | { allowed: false; retryAfterSeconds: number }

export function tokenBuckets(perMinute: number, now: () => number) {
  const refillPerMs = perMinute / 60_000
  const buckets = new Map<number, { tokens: number; at: number }>()
  return (key: number): Take => {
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

const digest = (value: string) => createHash('sha256').update(value).digest()

const missing = () =>
  new AppError('unauthorized', 'Send an Authorization: Bearer <token> header.', [], { 'www-authenticate': 'Bearer' })
const invalid = () =>
  new AppError('unauthorized', 'The API token is not valid.', [], {
    'www-authenticate': 'Bearer error="invalid_token"'
  })

export const apiTokenScheme = {
  apiToken: {
    type: 'http',
    scheme: 'bearer',
    description: 'One of the tokens in the server API_TOKENS setting.'
  }
} as const

export const apiTokenDocs = {
  security: [{ apiToken: [] }],
  responses: {
    401: problemRef('The Authorization header is missing or the token is not valid'),
    429: {
      ...problemRef('This token sent too many requests'),
      headers: {
        'Retry-After': { description: 'Seconds to wait before the next request', schema: { type: 'integer' as const } }
      }
    }
  }
}

export function apiToken({ tokens, perMinute, now = () => performance.now() }: ApiTokenOptions) {
  const digests = tokens.map(digest)
  const take = tokenBuckets(perMinute, now)

  function identify(header: string | null) {
    if (digests.length === 0) return -1
    const token = header?.match(/^Bearer +(\S+)$/i)?.[1]
    if (token === undefined) throw missing()
    const given = digest(token)
    const matches = digests.map((known) => timingSafeEqual(known, given))
    const index = matches.indexOf(true)
    if (index === -1) throw invalid()
    return index
  }

  return new Elysia().onTransform({ as: 'scoped' }, ({ request }) => {
    const result = take(identify(request.headers.get('authorization')))
    if (result.allowed) return
    const seconds = result.retryAfterSeconds
    throw new AppError('too_many_requests', `This token sent too many requests. Try again in ${seconds} s.`, [], {
      'retry-after': String(seconds)
    })
  })
}

export type ApiToken = ReturnType<typeof apiToken>
