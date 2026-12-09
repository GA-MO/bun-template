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
        requestBody: z.object({ content: z.record(z.string(), z.unknown()) }).optional(),
        security: z.array(z.record(z.string(), z.array(z.string()))).optional(),
        responses: z.record(z.string(), z.unknown()).optional()
      })
    )
  ),
  components: z.object({
    schemas: z.record(
      z.string(),
      z.object({
        required: z.array(z.string()).optional(),
        properties: z.record(z.string(), z.unknown()).optional()
      })
    ),
    securitySchemes: z.record(z.string(), z.object({ type: z.string(), scheme: z.string() })).optional()
  })
})

const spec = Spec.parse(JSON.parse(await buildSpec()))

describe('OpenAPI spec', () => {
  test('lists notes with the optional cursor and limit go-template takes', () => {
    const parameters = spec.paths['/notes']?.['get']?.parameters ?? []
    expect(parameters.map(({ name, required }) => [name, required])).toEqual([
      ['cursor', false],
      ['limit', false]
    ])
  })

  test('replaces a note with PUT, as go-template does', () => {
    expect(Object.keys(spec.paths['/notes/{id}'] ?? {}).sort()).toEqual(['delete', 'get', 'put'])
  })

  test('documents every error with the problem body go-template sends', () => {
    const problem = spec.components.schemas['Problem']
    expect(problem?.required).toEqual(['title', 'status', 'detail'])
    expect(Object.keys(problem?.properties ?? {})).toEqual(['title', 'status', 'detail', 'errors'])
    expect(spec.components.schemas['AccessProblem']).toBeUndefined()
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

  test('documents the bearer token on /chat with its 401 and 429 answers', () => {
    expect(spec.components.securitySchemes?.['bearer']).toEqual(
      expect.objectContaining({ type: 'http', scheme: 'bearer' })
    )
    const chat = spec.paths['/chat']?.['post']
    expect(chat?.security).toEqual([{ bearer: [] }])
    expect(Object.keys(chat?.responses ?? {})).toEqual(expect.arrayContaining(['401', '429']))
    expect(spec.paths['/notes']?.['get']?.security).toBeUndefined()
  })
})
