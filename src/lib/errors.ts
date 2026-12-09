export const problemKinds = {
  bad_request: { status: 400, title: 'Bad Request' },
  not_found: { status: 404, title: 'Not Found' },
  conflict: { status: 409, title: 'Conflict' },
  payload_too_large: { status: 413, title: 'Request Entity Too Large' },
  unsupported_media_type: { status: 415, title: 'Unsupported Media Type' },
  validation: { status: 422, title: 'Unprocessable Entity' },
  internal: { status: 500, title: 'Internal Server Error' },
  unavailable: { status: 503, title: 'Service Unavailable' }
} as const satisfies Record<string, { status: number; title: string }>

export type ProblemKind = keyof typeof problemKinds

export type FieldError = { location: string; message: string; value?: unknown }

export type RequestPart = 'body' | 'query' | 'path' | 'header' | 'cookie'

const maxEchoedValueLength = 256

function child(node: unknown, segment: string | number): unknown {
  if (Array.isArray(node)) return /^\d+$/.test(String(segment)) ? node[Number(segment)] : undefined
  if (typeof node === 'object' && node !== null && Object.hasOwn(node, segment)) {
    return Object.getOwnPropertyDescriptor(node, segment)?.value
  }
  return undefined
}

function isEchoable(value: unknown) {
  return value !== undefined && JSON.stringify(value).length <= maxEchoedValueLength
}

export function fieldError({
  in: part,
  path,
  message,
  input
}: {
  in: RequestPart
  path: readonly (string | number)[]
  message: string
  input: unknown
}): FieldError {
  const location = path.reduce<string>(
    (at, segment) => (/^\d+$/.test(String(segment)) ? `${at}[${segment}]` : `${at}.${segment}`),
    part
  )
  const value = path.reduce<unknown>(child, input)
  return isEchoable(value) ? { location, message, value } : { location, message }
}

export class AppError extends Error {
  readonly kind: ProblemKind
  readonly errors: readonly FieldError[]

  constructor(kind: ProblemKind, detail: string, errors: readonly FieldError[] = []) {
    super(detail)
    this.name = 'AppError'
    this.kind = kind
    this.errors = errors
  }
}
