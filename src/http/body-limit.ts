import { Elysia } from 'elysia'
import { AppError } from '../lib/errors'
import { problemResponse } from './problem'

export const maxBodyBytes = 1024 * 1024
export const serverBodyBackstopBytes = maxBodyBytes * 4

export const bodyLimit = new Elysia({ name: 'body-limit' }).onRequest(({ request }) => {
  const declared = Number(request.headers.get('content-length') ?? 0)
  if (!(declared > maxBodyBytes)) return
  const detail = `The request body is ${declared} bytes. Send ${maxBodyBytes} bytes or fewer.`
  return problemResponse(new AppError('payload_too_large', detail), new URL(request.url).pathname)
})
