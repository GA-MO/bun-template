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

export const maxEntries = 20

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

type Path = readonly (string | number)[]

function locationOf(part: RequestPart, path: Path) {
  return path.reduce<string>(
    (at, segment) => (/^\d+$/.test(String(segment)) ? `${at}[${segment}]` : `${at}.${segment}`),
    part
  )
}

function entry(location: string, message: string, value: unknown): FieldError {
  return isEchoable(value) ? { location, message, value } : { location, message }
}

export function fieldError({
  in: part,
  path,
  message,
  input
}: {
  in: RequestPart
  path: Path
  message: string
  input: unknown
}): FieldError {
  return entry(locationOf(part, path), message, path.reduce<unknown>(child, input))
}

export type Issue = { code?: string | undefined; path: Path; message: string; keys?: readonly string[] | undefined }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function issueErrors({
  in: part,
  issues,
  input
}: {
  in: RequestPart
  issues: readonly Issue[]
  input: unknown
}): FieldError[] {
  return issues
    .slice(0, maxEntries)
    .flatMap(({ code, path, message, keys }) => {
      if (code === 'unrecognized_keys' && keys) {
        const parent = path.reduce<unknown>(child, input)
        const at = locationOf(part, path)
        const value = isEchoable(parent) ? parent : undefined
        return keys.slice(0, maxEntries).map((key) => entry(`${at}.${key}`, 'unexpected property', value))
      }
      const key = path.at(-1)
      const parentPath = path.slice(0, -1)
      const parent = parentPath.reduce<unknown>(child, input)
      if (code === 'invalid_type' && key !== undefined && isRecord(parent) && !Object.hasOwn(parent, key)) {
        return [entry(locationOf(part, parentPath), `expected required property ${key} to be present`, parent)]
      }
      return [fieldError({ in: part, path, message, input })]
    })
    .slice(0, maxEntries)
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
