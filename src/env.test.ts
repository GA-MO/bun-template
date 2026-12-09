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
      CHAT_RATE_LIMIT: 10,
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

  test.each(['0', '-5', '1.5', 'abc', '20000'])('explains the range when CHAT_RATE_LIMIT is %s', (value) => {
    expect(() => parseEnv({ ...base, CHAT_RATE_LIMIT: value })).toThrow(
      'CHAT_RATE_LIMIT: Must be a whole number of requests per minute from 1 to 10000'
    )
  })

  const badEntries: [string, string, string][] = [
    [
      'too short',
      `${tokenA},,short-secret`,
      'API_TOKENS: Entry 3 is shorter than 16 characters, generate one with openssl rand -hex 32'
    ],
    ['a space inside', `my secret token value`, 'API_TOKENS: Entry 1 must be printable ASCII with no spaces'],
    ['a tab inside', `${tokenA},secret\ttoken-value-x`, 'API_TOKENS: Entry 2 must be printable ASCII with no spaces'],
    ['non-ASCII', `ความลับ-ยาวพอสมควรแล้วนะ`, 'API_TOKENS: Entry 1 must be printable ASCII with no spaces']
  ]
  test.each(badEntries)('names the API_TOKENS entry by position, never by value, when it is %s', (_, raw, message) => {
    const error = (() => {
      try {
        parseEnv({ ...base, API_TOKENS: raw })
      } catch (thrown) {
        return String(thrown)
      }
      return ''
    })()
    expect(error).toContain(message)
    for (const entry of raw.split(',').filter(Boolean)) expect(error).not.toContain(entry)
  })

  test('says how to make a token when production has none', () => {
    expect(() => parseEnv({ ...base, NODE_ENV: 'production' })).toThrow(
      'API_TOKENS: Required in production: a comma-separated list of tokens, for example from openssl rand -hex 32'
    )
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
    ['a token with a non-ASCII character', { ...base, API_TOKENS: `${'x'.repeat(16)}é` }, 'API_TOKENS']
  ]
  test.each(invalid)('refuses %s and names the variable', (_, source, variable) => {
    expect(() => parseEnv(source)).toThrow(variable)
  })
})
