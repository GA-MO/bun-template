import { Elysia, type ValidationError } from 'elysia'
import { z } from 'zod'
import { AppError, type FieldError, type ProblemKind, problemKinds } from '../lib/errors'

export const Problem = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    detail: z.string(),
    instance: z.string(),
    errors: z
      .array(
        z.discriminatedUnion('in', [
          z.object({ in: z.literal('body'), pointer: z.string(), detail: z.string() }),
          z.object({ in: z.enum(['query', 'params', 'headers', 'cookie']), name: z.string(), detail: z.string() })
        ])
      )
      .optional()
  })
  .meta({ description: 'RFC 9457 problem details' })

export type Problem = z.infer<typeof Problem>

const requestPartNames = {
  body: 'request body',
  query: 'query string',
  params: 'URL',
  headers: 'request headers',
  cookie: 'cookies'
} as const
type RequestPart = keyof typeof requestPartNames

function isRequestPart(value: string): value is RequestPart {
  return Object.hasOwn(requestPartNames, value)
}

function escapePointer(segment: string) {
  return segment.replaceAll('~', '~0').replaceAll('/', '~1')
}

function fieldError(part: RequestPart, path: string, detail: string): FieldError {
  const segments = path === 'root' ? [] : path.split('.').filter(Boolean)
  if (part === 'body') return { in: 'body', pointer: ['#', ...segments.map(escapePointer)].join('/'), detail }
  return { in: part, name: segments[0] ?? '', detail }
}

function fromValidation(error: Readonly<ValidationError>) {
  if (!isRequestPart(error.type)) {
    console.error(error)
    return new AppError('internal', 'The server built a response it could not send.')
  }
  const part = error.type
  const errors = error.all.map(({ path, message }) => fieldError(part, path, message ?? 'Invalid value'))
  const first = errors[0]
  const where = requestPartNames[part]
  const detail = first
    ? `The ${where} has ${errors.length} invalid field(s). First: ${first.detail}`
    : `The ${where} is invalid.`
  return new AppError('validation', detail, errors)
}

export function problemResponse(error: AppError, instance: string) {
  const { status, title } = problemKinds[error.kind]
  const problem: Problem = {
    type: `urn:problem:${error.kind}`,
    title,
    status,
    detail: error.message,
    instance,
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
        return problemResponse(error, path)
      case 'VALIDATION':
        return problemResponse(fromValidation(error), path)
      case 'PARSE':
        return problemResponse(
          simple(
            'bad_request',
            'The request body could not be read. Send valid JSON with content-type: application/json.'
          ),
          path
        )
      case 'NOT_FOUND':
        return problemResponse(simple('not_found', `No route matches ${request.method} ${path}.`), path)
      case 'INVALID_COOKIE_SIGNATURE':
      case 'INVALID_FILE_TYPE':
        return problemResponse(simple('bad_request', error.message), path)
      default:
        console.error(error)
        return problemResponse(simple('internal', 'The request failed on our side. Try again later.'), path)
    }
  })
