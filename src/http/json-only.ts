import { Elysia } from 'elysia'
import { AppError, fieldError } from '../lib/errors'
import { problemResponse } from './problem'

function hasBody({ headers }: Request) {
  const length = headers.get('content-length')
  return length === null ? headers.has('transfer-encoding') : length !== '0'
}

export const jsonOnly = new Elysia({ name: 'json-only' }).onRequest(async ({ request }) => {
  if (!hasBody(request)) return
  const type = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
  if (type === 'application/json') return
  const detail = `Send the body as JSON with content-type: application/json. This request sent ${type || 'no content type'}.`
  const message = `unknown content type: ${type || 'none'}`
  const errors = [fieldError({ in: 'body', path: [], message, input: await request.text() })]
  return problemResponse(new AppError('unsupported_media_type', detail, errors))
})
