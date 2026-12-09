import { describe, expect, test } from 'bun:test'
import { parseEnv } from './env'

const base = { NODE_ENV: 'development', DATABASE_URL: 'postgres://app@localhost:5432/app' } as const

describe('parseEnv', () => {
  test('fills defaults', () => {
    expect(parseEnv(base)).toEqual({
      ...base,
      PORT: 3000,
      DATABASE_POOL_MAX: 10,
      DATABASE_PREPARE: true,
      AI_PROVIDER: 'none'
    })
  })

  test('reads an OpenRouter setup', () => {
    expect(
      parseEnv({ ...base, AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'sk-or-x', OPENROUTER_MODEL: 'vendor/model' })
    ).toMatchObject({ AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'sk-or-x', OPENROUTER_MODEL: 'vendor/model' })
  })

  const invalid: [string, Record<string, string>, string][] = [
    ['no DATABASE_URL', { NODE_ENV: 'development' }, 'DATABASE_URL'],
    ['no NODE_ENV, so docs never turn on by accident', { DATABASE_URL: base.DATABASE_URL }, 'NODE_ENV'],
    ['a MySQL URL', { ...base, DATABASE_URL: 'mysql://app@localhost/app' }, 'DATABASE_URL'],
    ['a URL that is not a URL', { ...base, DATABASE_URL: 'localhost:5432' }, 'DATABASE_URL'],
    ['PORT 0', { ...base, PORT: '0' }, 'PORT'],
    ['PORT 70000', { ...base, PORT: '70000' }, 'PORT'],
    ['PORT abc', { ...base, PORT: 'abc' }, 'PORT'],
    ['PORT 30.5', { ...base, PORT: '30.5' }, 'PORT'],
    ['pool of 0', { ...base, DATABASE_POOL_MAX: '0' }, 'DATABASE_POOL_MAX'],
    ['DATABASE_PREPARE maybe', { ...base, DATABASE_PREPARE: 'maybe' }, 'DATABASE_PREPARE'],
    ['NODE_ENV staging', { ...base, NODE_ENV: 'staging' }, 'NODE_ENV'],
    ['an unknown AI_PROVIDER', { ...base, AI_PROVIDER: 'openai' }, 'AI_PROVIDER'],
    [
      'openrouter without a key',
      { ...base, AI_PROVIDER: 'openrouter', OPENROUTER_MODEL: 'vendor/model' },
      'OPENROUTER_API_KEY'
    ],
    [
      'openrouter with an empty model',
      { ...base, AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'k', OPENROUTER_MODEL: '' },
      'OPENROUTER_MODEL'
    ],
    ['the demo model in production', { ...base, NODE_ENV: 'production', AI_PROVIDER: 'mock' }, 'AI_PROVIDER']
  ]
  test.each(invalid)('refuses %s and names the variable', (_, source, variable) => {
    expect(() => parseEnv(source)).toThrow(variable)
  })
})
