import { afterAll, describe, expect, test } from 'bun:test'
import { createTestDatabase } from '../../scripts/local-postgres'
import { createApp } from '../app'
import { parseEnv } from '../env'

const database = await createTestDatabase()
afterAll(() => database.stop())

const tokenA = 'a'.repeat(32)
const tokenB = 'b'.repeat(32)
const body = JSON.stringify({ messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hi' }] }] })

function setup(tokens: readonly string[], perMinute = 20) {
  const clock = { now: 0 }
  const app = createApp({
    db: database.db,
    model: undefined,
    docs: false,
    access: { tokens, perMinute, now: () => clock.now }
  })
  const chat = (authorization?: string, payload = body) =>
    app.handle(
      new Request('http://localhost/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(authorization === undefined ? {} : { authorization }) },
        body: payload
      })
    )
  return { app, clock, chat }
}

describe('API token on /chat', () => {
  const rejected: [string, string | undefined, string][] = [
    ['no Authorization header', undefined, 'Send an Authorization: Bearer <token> header.'],
    ['the Basic scheme', `Basic ${btoa(`user:${tokenA}`)}`, 'Send an Authorization: Bearer <token> header.'],
    ['an empty token', 'Bearer ', 'Send an Authorization: Bearer <token> header.'],
    ['the scheme alone', 'Bearer', 'Send an Authorization: Bearer <token> header.'],
    ['a token with a space inside', `Bearer ${tokenA} ${tokenB}`, 'Send an Authorization: Bearer <token> header.'],
    ['a wrong token', `Bearer ${'c'.repeat(32)}`, 'The API token is not valid.'],
    ['a prefix of a real token', `Bearer ${tokenA.slice(0, 31)}`, 'The API token is not valid.'],
    ['a real token with an extra character', `Bearer ${tokenA}x`, 'The API token is not valid.']
  ]
  test.each(rejected)('answers %s with a 401 problem', async (_, authorization, detail) => {
    const response = await setup([tokenA, tokenB]).chat(authorization)
    expect(response.status).toBe(401)
    expect(response.headers.get('content-type')).toBe('application/problem+json')
    expect(response.headers.get('www-authenticate')).toStartWith('Bearer')
    const text = await response.text()
    expect(JSON.parse(text)).toMatchObject({ type: 'urn:problem:unauthorized', status: 401, detail })
    expect(text).not.toContain(tokenA)
    expect(text).not.toContain(tokenB)
  })

  test('accepts every configured token, with any case of the scheme and extra spaces', async () => {
    const { chat } = setup([tokenA, tokenB])
    for (const authorization of [`Bearer ${tokenA}`, `bearer ${tokenB}`, `BEARER   ${tokenA}`]) {
      expect((await chat(authorization)).status).toBe(503)
    }
  })

  test('checks the token before the body, so a stranger learns nothing about the schema', async () => {
    const response = await setup([tokenA]).chat(undefined, '{"messages":[]}')
    expect(response.status).toBe(401)
  })

  test('accepts tokens that had spaces around them or were listed twice in API_TOKENS', async () => {
    const env = parseEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://app@localhost:5432/app',
      API_TOKENS: `  ${tokenA} ,${tokenA},, ${tokenB}`
    })
    expect(env.API_TOKENS).toEqual([tokenA, tokenB])
    const { chat } = setup(env.API_TOKENS)
    expect((await chat(`Bearer ${tokenA}`)).status).toBe(503)
    expect((await chat(`Bearer ${tokenB}`)).status).toBe(503)
    expect((await chat(`Bearer  ${tokenA} `)).status).toBe(503)
  })

  test('leaves routes without the plugin open', async () => {
    const { app } = setup([tokenA])
    expect((await app.handle(new Request('http://localhost/notes'))).status).toBe(200)
  })
})

describe('rate limit per token', () => {
  test('answers a 429 problem with Retry-After once the bucket is empty, then lets the token back in', async () => {
    const { chat, clock } = setup([tokenA], 2)
    const auth = `Bearer ${tokenA}`
    expect((await chat(auth)).status).toBe(503)
    expect((await chat(auth)).status).toBe(503)

    const limited = await chat(auth)
    expect(limited.status).toBe(429)
    expect(limited.headers.get('retry-after')).toBe('30')
    expect(limited.headers.get('content-type')).toBe('application/problem+json')
    expect(await limited.json()).toMatchObject({
      type: 'urn:problem:too_many_requests',
      detail: 'This token sent too many requests. Try again in 30 s.'
    })

    clock.now = 29_000
    const stillLimited = await chat(auth)
    expect(stillLimited.status).toBe(429)
    expect(stillLimited.headers.get('retry-after')).toBe('1')

    clock.now = 30_000
    expect((await chat(auth)).status).toBe(503)
    expect((await chat(auth)).status).toBe(429)
  })

  test('refills to the limit and no further after a long wait', async () => {
    const { chat, clock } = setup([tokenA], 3)
    const auth = `Bearer ${tokenA}`
    clock.now = 3_600_000
    for (let i = 0; i < 3; i++) expect((await chat(auth)).status).toBe(503)
    expect((await chat(auth)).status).toBe(429)
  })

  test('keeps a separate bucket for each token', async () => {
    const { chat } = setup([tokenA, tokenB], 1)
    expect((await chat(`Bearer ${tokenA}`)).status).toBe(503)
    expect((await chat(`Bearer ${tokenA}`)).status).toBe(429)
    expect((await chat(`Bearer ${tokenB}`)).status).toBe(503)
  })

  test('does not spend a token on requests that fail the token check', async () => {
    const { chat } = setup([tokenA], 1)
    for (let i = 0; i < 5; i++) expect((await chat(`Bearer ${tokenB}`)).status).toBe(401)
    expect((await chat(`Bearer ${tokenA}`)).status).toBe(503)
  })

  test('without API_TOKENS, accepts requests with no header and still limits them', async () => {
    const { chat } = setup([], 1)
    expect((await chat()).status).toBe(503)
    expect((await chat()).status).toBe(429)
  })
})
