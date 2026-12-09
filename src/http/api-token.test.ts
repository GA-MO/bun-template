import { afterAll, describe, expect, spyOn, test } from 'bun:test'
import { Elysia } from 'elysia'
import { createTestDatabase } from '../../scripts/local-postgres'
import { createApp } from '../app'
import { parseEnv } from '../env'
import { apiToken, apiTokenDocs } from './api-token'

const database = await createTestDatabase()
afterAll(() => database.stop())

const tokenA = 'a'.repeat(32)
const tokenB = 'b'.repeat(32)
const body = JSON.stringify({ messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hi' }] }] })
const unauthorized = {
  title: 'Unauthorized',
  status: 401,
  detail: 'Send a valid API token in the Authorization header as Bearer <token>.'
}

function setup(tokens: readonly string[], perMinute = 10) {
  const clock = { now: 0 }
  const app = createApp({
    db: database.db,
    model: undefined,
    docs: false,
    access: { tokens, perMinute, now: () => clock.now }
  })
  const send = (init: { path?: string; authorization?: string; payload?: string; headers?: Record<string, string> }) =>
    app.handle(
      new Request(`http://localhost${init.path ?? '/chat'}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(init.authorization === undefined ? {} : { authorization: init.authorization }),
          ...init.headers
        },
        body: init.payload ?? body
      })
    )
  const chat = (authorization?: string) => send(authorization === undefined ? {} : { authorization })
  return { app, clock, chat, send }
}

async function expectUnauthorized(response: Response) {
  expect(response.status).toBe(401)
  expect(response.headers.get('content-type')).toBe('application/problem+json')
  expect(response.headers.get('www-authenticate')).toBe('Bearer realm="api"')
  const text = await response.text()
  expect(JSON.parse(text)).toStrictEqual(unauthorized)
  expect(text).not.toContain(tokenA)
  expect(text).not.toContain(tokenB)
}

describe('API token', () => {
  const rejected: [string, string | undefined][] = [
    ['no Authorization header', undefined],
    ['the Basic scheme', `Basic ${btoa(`user:${tokenA}`)}`],
    ['an empty token', 'Bearer '],
    ['the scheme alone', 'Bearer'],
    ['a tab between scheme and token', `Bearer\t${tokenA}`],
    ['a token with a space inside', `Bearer ${tokenA} ${tokenB}`],
    ['a wrong token', `Bearer ${'c'.repeat(32)}`],
    ['a prefix of a real token', `Bearer ${tokenA.slice(0, 31)}`],
    ['a real token with an extra character', `Bearer ${tokenA}x`]
  ]
  test.each(rejected)('answers %s with the one 401 body', async (_, authorization) => {
    await expectUnauthorized(await setup([tokenA, tokenB]).chat(authorization))
  })

  test('accepts every configured token, any case of the scheme, and extra spaces', async () => {
    const { chat } = setup([tokenA, tokenB])
    for (const authorization of [`Bearer ${tokenA}`, `bearer ${tokenB}`, `BEARER   ${tokenA}   `]) {
      expect((await chat(authorization)).status).toBe(503)
    }
  })

  const beforeBody: [string, Parameters<ReturnType<typeof setup>['send']>[0]][] = [
    ['a body that fails the schema', { payload: '{"messages":[]}' }],
    ['malformed JSON', { payload: '{"messages":' }],
    ['an empty body', { payload: '' }],
    ['a form body', { payload: 'a=1', headers: { 'content-type': 'application/x-www-form-urlencoded' } }],
    ['a body declared over 1 MB', { headers: { 'content-length': String(2 * 1024 * 1024) } }],
    ['a trailing slash on the path', { path: '/chat/' }]
  ]
  test.each(beforeBody)('answers 401 before looking at %s', async (_, init) => {
    await expectUnauthorized(await setup([tokenA]).send(init))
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
  })

  test('leaves routes without the bearer requirement open', async () => {
    const { app } = setup([tokenA])
    expect((await app.handle(new Request('http://localhost/notes'))).status).toBe(200)
    expect((await app.handle(new Request('http://localhost/health'))).status).toBe(200)
  })
})

describe('rate limit', () => {
  test('answers 429 with Retry-After and the seconds in the detail, then lets the token back in', async () => {
    const { chat, clock } = setup([tokenA], 2)
    const auth = `Bearer ${tokenA}`
    expect((await chat(auth)).status).toBe(503)
    expect((await chat(auth)).status).toBe(503)

    const limited = await chat(auth)
    expect(limited.status).toBe(429)
    expect(limited.headers.get('retry-after')).toBe('30')
    expect(limited.headers.get('content-type')).toBe('application/problem+json')
    expect(await limited.json()).toStrictEqual({
      title: 'Too Many Requests',
      status: 429,
      detail: 'Too many requests. Try again in 30 seconds.'
    })

    clock.now = 29_001
    const stillLimited = await chat(auth)
    expect(stillLimited.headers.get('retry-after')).toBe('1')

    clock.now = 30_000
    expect((await chat(auth)).status).toBe(503)
    expect((await chat(auth)).status).toBe(429)
  })

  test('does not spend anything on a refused request', async () => {
    const { chat, clock } = setup([tokenA], 1)
    const auth = `Bearer ${tokenA}`
    expect((await chat(auth)).status).toBe(503)
    for (let i = 0; i < 50; i++) expect((await chat(auth)).status).toBe(429)
    clock.now = 60_000
    expect((await chat(auth)).status).toBe(503)
  })

  test('refills to the limit and no further after a long wait', async () => {
    const { chat, clock } = setup([tokenA], 3)
    clock.now = 3_600_000
    for (let i = 0; i < 3; i++) expect((await chat(`Bearer ${tokenA}`)).status).toBe(503)
    expect((await chat(`Bearer ${tokenA}`)).status).toBe(429)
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

  test('without API_TOKENS, needs no header and shares one bucket among all callers', async () => {
    const { chat } = setup([], 1)
    expect((await chat()).status).toBe(503)
    expect((await chat(`Bearer ${tokenA}`)).status).toBe(429)
  })

  test('keeps separate buckets for each protected route and enforces every route that declares bearer', async () => {
    const guard = apiToken({ tokens: [tokenA], perMinute: 1, now: () => 0 })
    const app = new Elysia()
      .use(guard.plugin)
      .get('/a', () => 'a', { detail: { ...apiTokenDocs } })
      .get('/b/:id', () => 'b', { detail: { ...apiTokenDocs } })
      .get('/open', () => 'open')
    guard.watch(app)
    const get = (path: string, authorization?: string) =>
      app.handle(
        new Request(`http://localhost${path}`, authorization === undefined ? {} : { headers: { authorization } })
      )
    const auth = `Bearer ${tokenA}`
    expect((await get('/a')).status).toBe(401)
    expect((await get('/b/7')).status).toBe(401)
    expect((await get('/open')).status).toBe(200)
    expect((await get('/a', auth)).status).toBe(200)
    expect((await get('/a', auth)).status).toBe(429)
    expect((await get('/b/7', auth)).status).toBe(200)
    expect((await get('/b/8/', auth)).status).toBe(429)
  })

  test('covers every way Elysia can reach a protected route: HEAD, all(), wildcards, optional params, late routes', async () => {
    const guard = apiToken({ tokens: [tokenA], perMinute: 100, now: () => 0 })
    const ran: string[] = []
    const paid = { detail: { ...apiTokenDocs } }
    const app = new Elysia()
      .use(guard.plugin)
      .get('/paid', () => ran.push('paid'), paid)
      .all('/any', () => ran.push('any'), paid)
      .post('/files/*', () => ran.push('files'), { ...paid, parse: 'json' })
      .post('/items/:id?', () => ran.push('items'), { ...paid, parse: 'json' })
      .get('/b/:id', () => ran.push('b'), paid)
      .get('/b/special', () => ran.push('special'))
    guard.watch(app)
    app.get('/late', () => ran.push('late'), paid)
    const call = (method: string, path: string, init: { authorization?: string; body?: string } = {}) =>
      app.handle(
        new Request(`http://localhost${path}`, {
          method,
          headers: {
            ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
            ...(init.authorization === undefined ? {} : { authorization: init.authorization })
          },
          ...(init.body === undefined ? {} : { body: init.body })
        })
      )
    const strangers: [string, string, string | undefined][] = [
      ['HEAD', '/paid', undefined],
      ['GET', '/any', undefined],
      ['DELETE', '/any', undefined],
      ['POST', '/files/a/b', '{"broken":'],
      ['POST', '/items', '{"broken":'],
      ['POST', '/items/7', '{"broken":'],
      ['GET', '/b/7', undefined],
      ['GET', '/late', undefined]
    ]
    for (const [method, path, body] of strangers) {
      const response = await call(method, path, body === undefined ? {} : { body })
      expect([method, path, response.status]).toEqual([method, path, 401])
    }
    expect(ran).toEqual([])
    expect((await call('GET', '/b/special')).status).toBe(401)
    expect((await call('HEAD', '/paid', { authorization: `Bearer ${tokenA}` })).status).toBe(200)
    expect((await call('GET', '/late', { authorization: `Bearer ${tokenA}` })).status).toBe(200)
  })

  test('asks for a token whenever any protected route could answer, whichever route Elysia picks', async () => {
    const guard = apiToken({ tokens: [tokenA], perMinute: 100, now: () => 0 })
    const ran: string[] = []
    const paid = { detail: { ...apiTokenDocs } }
    const app = new Elysia()
      .use(guard.plugin)
      .all('/x', () => ran.push('all /x'))
      .post('/x', () => ran.push('post /x'), { ...paid, parse: 'json' })
      .get('/h', () => ran.push('get /h'))
      .head('/h', () => ran.push('head /h'), paid)
      .all('/d/:id', () => ran.push('all /d'))
      .put('/d/:id', () => ran.push('put /d'), paid)
      .post('/:y/b', () => ran.push('open /:y/b'), { parse: 'json' })
      .post('/a/:x', () => ran.push('paid /a/:x'), { ...paid, parse: 'json' })
      .all('/w/:id', () => ran.push('open /w/:id'))
      .post('/w/*', () => ran.push('paid /w/*'), { ...paid, parse: 'json' })
      .post('/files*', () => ran.push('paid /files*'), { ...paid, parse: 'json' })
    guard.watch(app)
    const broken = { headers: { 'content-type': 'application/json' }, body: '{"broken":' }
    const cases: [string, string, boolean][] = [
      ['POST', '/x', true],
      ['HEAD', '/h', false],
      ['PUT', '/d/1', false],
      ['POST', '/a/b', true],
      ['POST', '/w/1', true],
      ['POST', '/filesX', true]
    ]
    for (const [method, path, withBody] of cases) {
      const response = await app.handle(new Request(`http://localhost${path}`, { method, ...(withBody ? broken : {}) }))
      expect([method, path, response.status]).toEqual([method, path, 401])
    }
    expect(ran).toEqual([])
  })

  test('still checks a protected route that the path patterns miss, and charges it once', async () => {
    const guard = apiToken({ tokens: [tokenA], perMinute: 1, now: () => 0 })
    const ran: string[] = []
    const app = new Elysia().use(guard.plugin).post('/ไทย', () => ran.push('paid'), {
      detail: { ...apiTokenDocs },
      parse: 'json'
    })
    guard.watch(app)
    const post = (authorization?: string) =>
      app.handle(
        new Request('http://localhost/ไทย', {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) },
          body: '{}'
        })
      )
    expect((await post()).status).toBe(401)
    expect((await post(`Bearer ${tokenA}`)).status).toBe(200)
    expect((await post(`Bearer ${tokenA}`)).status).toBe(429)
    expect(ran).toEqual(['paid'])
  })

  test('notices a route replaced in place after the first request', async () => {
    const guard = apiToken({ tokens: [tokenA], perMinute: 100, now: () => 0 })
    const app = new Elysia().use(guard.plugin).get('/r', () => 'open')
    guard.watch(app)
    expect((await app.handle(new Request('http://localhost/r'))).status).toBe(200)
    app.get('/r', () => 'paid', { detail: { ...apiTokenDocs } })
    expect((await app.handle(new Request('http://localhost/r'))).status).toBe(401)
  })

  test('refuses a token padded with a no-break space, as go-template does', async () => {
    const { chat } = setup([tokenA])
    for (const authorization of [`Bearer ${tokenA} `, ` Bearer ${tokenA}`, `Bearer  ${tokenA}`]) {
      expect((await chat(authorization)).status).toBe(401)
    }
  })

  test('fails closed when the guard was never told which app to watch', async () => {
    const guard = apiToken({ tokens: [tokenA], perMinute: 1 })
    const app = new Elysia().use(guard.plugin).get('/paid', () => 'paid', { detail: { ...apiTokenDocs } })
    const logged = spyOn(console, 'error').mockImplementation(() => undefined)
    const response = await app.handle(new Request('http://localhost/paid'))
    expect(logged).toHaveBeenCalled()
    logged.mockRestore()
    expect(response.status).toBe(500)
    expect(response.headers.get('content-type')).toBe('application/problem+json')
    expect(await response.json()).toStrictEqual({
      title: 'Internal Server Error',
      status: 500,
      detail: 'The request failed on our side. Try again later.'
    })
  })
})
