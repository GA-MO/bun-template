import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { buildSpec } from '../scripts/openapi'

const Spec = z.object({
  paths: z.record(
    z.string(),
    z.record(
      z.string(),
      z.object({
        parameters: z.array(z.object({ name: z.string(), required: z.boolean() })).optional(),
        requestBody: z.object({ content: z.record(z.string(), z.unknown()) }).optional()
      })
    )
  ),
  components: z.object({ schemas: z.record(z.string(), z.object({ required: z.array(z.string()).optional() })) })
})

const spec = Spec.parse(JSON.parse(await buildSpec()))

describe('OpenAPI spec', () => {
  test('marks query fields with defaults as optional for clients', () => {
    const parameters = spec.paths['/notes']?.['get']?.parameters ?? []
    expect(parameters.map(({ name, required }) => [name, required])).toEqual([
      ['page', false],
      ['pageSize', false],
      ['q', false]
    ])
  })

  test('documents errors as RFC 9457 problems', () => {
    expect(spec.components.schemas['Problem']?.required).toEqual(['type', 'title', 'status', 'detail', 'instance'])
  })

  test('lists only JSON request bodies, matching the 415 for anything else', () => {
    const bodies = Object.entries(spec.paths).flatMap(([path, operations]) =>
      Object.entries(operations).flatMap(([method, { requestBody }]) =>
        requestBody ? [[`${method} ${path}`, Object.keys(requestBody.content)]] : []
      )
    )
    expect(bodies.length).toBeGreaterThan(0)
    for (const [operation, types] of bodies) expect([operation, types]).toEqual([operation, ['application/json']])
  })
})
