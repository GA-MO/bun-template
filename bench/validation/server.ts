import { Elysia, t } from 'elysia'
import { z } from 'zod'

const note = {
  id: '01936b7c-3f3c-7a51-9d3e-5d6b1f0a2c11',
  createdAt: '2026-12-10T00:00:00.000Z',
  updatedAt: '2026-12-10T00:00:00.000Z'
}

const typebox = {
  body: t.Object(
    { title: t.String({ minLength: 1, maxLength: 200 }), body: t.String({ maxLength: 10_000, default: '' }) },
    { additionalProperties: false }
  ),
  note: t.Object({
    id: t.String({ format: 'uuid' }),
    title: t.String(),
    body: t.String(),
    createdAt: t.String({ format: 'date-time' }),
    updatedAt: t.String({ format: 'date-time' })
  })
}

const zod = {
  body: z.strictObject({ title: z.string().min(1).max(200), body: z.string().max(10_000).default('') }),
  note: z.object({
    id: z.uuid(),
    title: z.string(),
    body: z.string(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime()
  })
}

export function createBenchApp(variant: 'typebox' | 'zod') {
  const app = new Elysia().get('/ping', () => 'ok')
  return variant === 'typebox'
    ? app.post('/notes', ({ body }) => ({ ...note, ...body }), { body: typebox.body, response: typebox.note })
    : app.post('/notes', ({ body }) => ({ ...note, ...body }), { body: zod.body, response: zod.note })
}

if (import.meta.main) {
  const variant = process.argv[2] === 'zod' ? 'zod' : 'typebox'
  const port = Number(process.env['PORT'] ?? 3100)
  createBenchApp(variant).listen(port)
  console.log(`ready ${variant} ${port}`)
}
