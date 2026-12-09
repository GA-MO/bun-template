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

  test('accepts only JSON request bodies', () => {
    for (const [path, method] of [
      ['/notes', 'post'],
      ['/notes/{id}', 'patch'],
      ['/chat', 'post']
    ] as const) {
      expect(Object.keys(spec.paths[path]?.[method]?.requestBody?.content ?? {})).toEqual(['application/json'])
    }
  })
})
