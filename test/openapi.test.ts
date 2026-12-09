import { describe, expect, test } from 'bun:test'
import { buildSpec } from '../scripts/openapi'

const spec = JSON.parse(await buildSpec())

describe('OpenAPI spec', () => {
  test('marks query fields with defaults as optional for clients', () => {
    const parameters: { name: string; required: boolean }[] = spec.paths['/notes'].get.parameters
    expect(parameters.map(({ name, required }) => [name, required])).toEqual([
      ['page', false],
      ['pageSize', false],
      ['q', false]
    ])
  })

  test('documents errors as RFC 9457 problems', () => {
    expect(spec.components.schemas.Problem.required).toEqual(['type', 'title', 'status', 'detail', 'instance'])
  })
})
