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
      API_TOKENS: [],
      CHAT_RATE_LIMIT: 20,
      AI_PROVIDER: 'none'
    })
  })

  const tokenA = 'a'.repeat(32)
  const tokenB = 'b'.repeat(32)

  test('trims API_TOKENS, drops empty entries and duplicates', () => {
    expect(parseEnv({ ...base, API_TOKENS: ` ${tokenA} ,${tokenB},, ${tokenA},` }).API_TOKENS).toEqual([tokenA, tokenB])
  })

  test('starts in production with tokens', () => {
    expect(parseEnv({ ...base, NODE_ENV: 'production', API_TOKENS: tokenA }).API_TOKENS).toEqual([tokenA])
  })

  test('never prints a rejected token', () => {
    const secret = 'short-secret'
    expect(() => parseEnv({ ...base, API_TOKENS: `${tokenA},${secret}` })).toThrow('API_TOKENS')
    expect(() => parseEnv({ ...base, API_TOKENS: `${tokenA},${secret}` })).not.toThrow(secret)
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
    ['the demo model in production', { ...base, NODE_ENV: 'production', AI_PROVIDER: 'mock' }, 'AI_PROVIDER'],
    ['production without API_TOKENS', { ...base, NODE_ENV: 'production' }, 'API_TOKENS'],
    [
      'production with only commas in API_TOKENS',
      { ...base, NODE_ENV: 'production', API_TOKENS: ' , ,' },
      'API_TOKENS'
    ],
    ['a token shorter than 16 characters', { ...base, API_TOKENS: 'abc' }, 'API_TOKENS'],
    ['a token with a space inside', { ...base, API_TOKENS: `${'x'.repeat(10)} ${'y'.repeat(10)}` }, 'API_TOKENS'],
    ['a token with a non-ASCII character', { ...base, API_TOKENS: `${'x'.repeat(16)}é` }, 'API_TOKENS'],
    ['CHAT_RATE_LIMIT 0', { ...base, CHAT_RATE_LIMIT: '0' }, 'CHAT_RATE_LIMIT'],
    ['CHAT_RATE_LIMIT -5', { ...base, CHAT_RATE_LIMIT: '-5' }, 'CHAT_RATE_LIMIT'],
    ['CHAT_RATE_LIMIT 1.5', { ...base, CHAT_RATE_LIMIT: '1.5' }, 'CHAT_RATE_LIMIT'],
    ['CHAT_RATE_LIMIT abc', { ...base, CHAT_RATE_LIMIT: 'abc' }, 'CHAT_RATE_LIMIT'],
    ['CHAT_RATE_LIMIT 20000', { ...base, CHAT_RATE_LIMIT: '20000' }, 'CHAT_RATE_LIMIT']
  ]
  test.each(invalid)('refuses %s and names the variable', (_, source, variable) => {
    expect(() => parseEnv(source)).toThrow(variable)
  })
})
