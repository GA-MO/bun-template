import { Elysia, type ValidationError } from 'elysia'
import { z } from 'zod'
import {
  AppError,
  type Issue,
  issueErrors,
  maxEntries,
  type ProblemKind,
  problemKinds,
  type RequestPart
} from '../lib/errors'

export const Problem = z
  .object({
    title: z.string(),
    status: z.number().int(),
    detail: z.string(),
    errors: z
      .array(
        z.object({
          location: z.string().meta({ examples: ['body.messages[0].parts[1].url', 'query.limit', 'path.id'] }),
          message: z.string(),
          value: z.unknown().optional().meta({ description: 'The rejected value, when it is short' })
        })
      )
      .optional()
  })
  .meta({ description: 'Problem details (RFC 9457)' })

export type Problem = z.infer<typeof Problem>

const requestParts = {
  body: { part: 'body', name: 'request body' },
  query: { part: 'query', name: 'query string' },
  params: { part: 'path', name: 'URL' },
  headers: { part: 'header', name: 'request headers' },
  cookie: { part: 'cookie', name: 'cookies' }
} as const satisfies Record<string, { part: RequestPart; name: string }>

function isMappedPart(value: string): value is keyof typeof requestParts {
  return Object.hasOwn(requestParts, value)
}

function issuesOf(error: Readonly<ValidationError>): Issue[] {
  if (error.model instanceof z.ZodType) {
    const parsed = error.model.safeParse(error.value)
    if (!parsed.success) {
      return parsed.error.issues.map((issue) => ({
        ...issue,
        path: issue.path.map((segment) => (typeof segment === 'number' ? segment : String(segment)))
      }))
    }
  }
  return error.all.map(({ path, message }) => ({
    path: path === 'root' ? [] : path.split('.').filter(Boolean),
    message: message ?? 'Invalid value'
  }))
}

function fromValidation(error: Readonly<ValidationError>) {
  if (!isMappedPart(error.type)) {
    console.error(error)
    return new AppError('internal', 'The server built a response it could not send.')
  }
  const { part, name } = requestParts[error.type]
  const errors = issueErrors({ in: part, issues: issuesOf(error), input: error.value })
  const first = errors[0]
  const detail = first
    ? `The ${name} has ${errors.length === maxEntries ? 'at least ' : ''}${errors.length} invalid field(s). First: ${first.message}`
    : `The ${name} is invalid.`
  return new AppError('validation', detail, errors)
}

export function problemResponse(error: AppError) {
  const { status, title } = problemKinds[error.kind]
  const problem: Problem = {
    title,
    status,
    detail: error.message,
    ...(error.errors.length > 0 && { errors: [...error.errors] })
  }
  return new Response(JSON.stringify(problem), {
    status,
    headers: { 'content-type': 'application/problem+json' }
  })
}

function simple(kind: ProblemKind, detail: string) {
  return new AppError(kind, detail)
}

export const problemRef = (description: string) => ({
  description,
  content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } } }
})

export const problemDetails = new Elysia({ name: 'problem-details' })
  .model({ Problem })
  .error({ AppError })
  .onError({ as: 'global' }, ({ code, error, request, path }) => {
    switch (code) {
      case 'AppError':
        return problemResponse(error)
      case 'VALIDATION':
        return problemResponse(fromValidation(error))
      case 'PARSE': {
        const message = error.cause instanceof Error ? error.cause.message : 'The body is not valid JSON'
        return problemResponse(
          new AppError(
            'bad_request',
            'The request body could not be read. Send valid JSON with content-type: application/json.',
            [{ location: 'body', message }]
          )
        )
      }
      case 'NOT_FOUND':
        return problemResponse(simple('not_found', `No route matches ${request.method} ${path}.`))
      case 'INVALID_COOKIE_SIGNATURE':
      case 'INVALID_FILE_TYPE':
        return problemResponse(simple('bad_request', error.message))
      default:
        console.error(error)
        return problemResponse(simple('internal', 'The request failed on our side. Try again later.'))
    }
  })
