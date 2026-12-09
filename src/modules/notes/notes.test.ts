import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { createTestDatabase } from '../../../scripts/local-postgres'
import { client, openAccess } from '../../../test/http'
import { createApp } from '../../app'
import { notes } from '../../db/schema'
import { NoteModel, NotePage } from './model'

const database = await createTestDatabase()
const app = createApp({ db: database.db, model: undefined, docs: false, access: openAccess })
const call = client(app)

afterAll(() => database.stop())
beforeEach(async () => {
  await database.db.execute(sql`truncate notes`)
})

async function create(title: string, body = '') {
  const { status, json } = await call('POST', '/notes', { title, body })
  expect(status).toBe(201)
  return NoteModel.note.parse(json)
}

describe('notes CRUD', () => {
  test('creates, reads, updates and deletes a note', async () => {
    const created = await create('  ซื้อนม  ', 'สองขวด')
    expect(created).toMatchObject({ title: 'ซื้อนม', body: 'สองขวด' })
    expect(new Date(created.createdAt).toISOString()).toBe(created.createdAt)

    expect((await call('GET', `/notes/${created.id}`)).json).toEqual(created)

    const updated = await call('PATCH', `/notes/${created.id}`, { body: 'three bottles' })
    expect(updated.status).toBe(200)
    expect(updated.json).toMatchObject({ id: created.id, title: 'ซื้อนม', body: 'three bottles' })

    expect((await call('DELETE', `/notes/${created.id}`)).status).toBe(204)
    expect((await call('GET', `/notes/${created.id}`)).status).toBe(404)
    expect((await call('DELETE', `/notes/${created.id}`)).status).toBe(404)
  })

  test('defaults body to an empty string', async () => {
    expect(await create('Title only')).toMatchObject({ body: '' })
  })

  test('pages newest first with totals', async () => {
    const start = Date.parse('2026-01-01T00:00:00Z')
    await database.db.insert(notes).values(
      Array.from({ length: 25 }, (_, index) => ({
        title: `note ${index + 1}`,
        createdAt: new Date(start + index * 1000)
      }))
    )
    const { status, json } = await call('GET', '/notes?page=2&pageSize=10')
    expect(status).toBe(200)
    expect(json).toMatchObject({ page: 2, pageSize: 10, total: 25, totalPages: 3 })
    expect(NotePage.parse(json).items.map((note) => note.title)).toEqual(
      Array.from({ length: 10 }, (_, i) => `note ${15 - i}`)
    )
  })

  test('uses page 1 and 20 per page when the query is empty', async () => {
    await create('only')
    expect((await call('GET', '/notes')).json).toMatchObject({ page: 1, pageSize: 20, total: 1, totalPages: 1 })
  })

  test('returns an empty page past the end', async () => {
    await create('only')
    expect((await call('GET', '/notes?page=99')).json).toMatchObject({ items: [], total: 1, page: 99 })
  })

  test('searches title and body, treating % and _ as plain text', async () => {
    await create('100% done')
    await create('100 done')
    await create('snake_case', 'x')
    await create('other', 'body mentions DONE')
    const percent = NotePage.parse((await call('GET', `/notes?q=${encodeURIComponent('100%')}`)).json)
    expect(percent.items.map((note) => note.title)).toEqual(['100% done'])
    const underscore = NotePage.parse((await call('GET', '/notes?q=e_c')).json)
    expect(underscore.items.map((note) => note.title)).toEqual(['snake_case'])
    const caseInsensitive = NotePage.parse((await call('GET', '/notes?q=done')).json)
    expect(caseInsensitive.total).toBe(3)
  })
})

describe('notes errors have the same problem body as go-template', () => {
  test('unknown id is 404 with a readable detail', async () => {
    const id = '0b9d6c1e-3f3c-4a51-9d3e-5d6b1f0a2c11'
    const { status, type, json } = await call('GET', `/notes/${id}`)
    expect(status).toBe(404)
    expect(type).toBe('application/problem+json')
    expect(json).toStrictEqual({
      title: 'Not Found',
      status: 404,
      detail: `No note has id ${id}. It may have been deleted.`
    })
  })

  test('blank title points at the field', async () => {
    const { status, type, json } = await call('POST', '/notes', { title: '   ' })
    expect(status).toBe(422)
    expect(type).toBe('application/problem+json')
    expect(json).toStrictEqual({
      title: 'Unprocessable Entity',
      status: 422,
      detail: 'The request body has 1 invalid field(s). First: Title cannot be empty',
      errors: [{ location: 'body.title', message: 'Title cannot be empty', value: '   ' }]
    })
  })

  test('malformed JSON is a 400', async () => {
    const { status, json } = await call('POST', '/notes', '{"title": ')
    expect(status).toBe(400)
    expect(json).toMatchObject({ title: 'Bad Request', status: 400 })
  })

  test('a body over 1 MB is a 413 problem', async () => {
    const body = JSON.stringify({ title: 'big', body: 'x'.repeat(1024 * 1024) })
    const response = await app.handle(
      new Request('http://localhost/notes', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': String(body.length) },
        body
      })
    )
    expect(response.status).toBe(413)
    expect(await response.json()).toMatchObject({
      title: 'Request Entity Too Large',
      detail: expect.stringContaining('1048576')
    })
  })

  test.each([
    ['form data', 'application/x-www-form-urlencoded', 'title=x'],
    ['plain text', 'text/plain', '{"title":"x"}'],
    ['no content type', '', '{"title":"x"}']
  ])('a %s body is a 415 problem', async (_, type, body) => {
    const headers: Record<string, string> = {
      'content-length': String(body.length),
      ...(type && { 'content-type': type })
    }
    const response = await app.handle(new Request('http://localhost/notes', { method: 'POST', headers, body }))
    expect(response.status).toBe(415)
    expect(await response.json()).toMatchObject({ title: 'Unsupported Media Type', status: 415 })
  })

  test('a route that does not exist is a 404 problem', async () => {
    const { status, json } = await call('GET', '/nope')
    expect(status).toBe(404)
    expect(json).toMatchObject({ detail: 'No route matches GET /nope.' })
  })

  const badBodies: [string, unknown, string][] = [
    ['missing title', {}, 'body.title'],
    ['title is a number', { title: 42 }, 'body.title'],
    ['title is null', { title: null }, 'body.title'],
    ['title over 200 chars', { title: 'x'.repeat(201) }, 'body.title'],
    ['body over 10,000 chars', { title: 'ok', body: 'x'.repeat(10_001) }, 'body.body'],
    ['misspelled field', { title: 'ok', titel: 'typo' }, 'body'],
    ['a NUL character in the title', { title: 'a\u0000b' }, 'body.title'],
    ['a NUL character in the body', { title: 'ok', body: 'a\u0000b' }, 'body.body'],
    ['an array instead of an object', [{ title: 'ok' }], 'body']
  ]
  test.each(badBodies)('create rejects %s', async (_, body, location) => {
    const { status, json } = await call('POST', '/notes', body)
    expect(status).toBe(422)
    expect(json).toMatchObject({ errors: [{ location }] })
  })

  test('echoes a short rejected value and leaves out a long one', async () => {
    const { json } = await call('POST', '/notes', { title: 42, body: 'x'.repeat(10_001) })
    expect(json).toMatchObject({
      errors: [
        { location: 'body.title', message: expect.any(String), value: 42 },
        { location: 'body.body', message: expect.any(String) }
      ]
    })
    expect(JSON.stringify(json)).not.toContain('x'.repeat(300))
  })

  test('an empty patch says which fields to send', async () => {
    const note = await create('keep')
    const { status, json } = await call('PATCH', `/notes/${note.id}`, {})
    expect(status).toBe(422)
    expect(json).toMatchObject({ errors: [{ location: 'body', message: 'Send at least one of title or body' }] })
  })

  test('patching a missing note is 404', async () => {
    const { status } = await call('PATCH', '/notes/0b9d6c1e-3f3c-4a51-9d3e-5d6b1f0a2c11', { title: 'x' })
    expect(status).toBe(404)
  })

  const badQueries: [string, string][] = [
    ['page=0', 'page'],
    ['page=-1', 'page'],
    ['page=1.5', 'page'],
    ['page=abc', 'page'],
    ['page=1&page=2', 'page'],
    ['page=99999999999', 'page'],
    ['pageSize=0', 'pageSize'],
    ['pageSize=101', 'pageSize'],
    [`q=${'x'.repeat(101)}`, 'q'],
    ['q=%00', 'q']
  ]
  test.each(badQueries)('list rejects ?%s', async (query, name) => {
    const { status, json } = await call('GET', `/notes?${query}`)
    expect(status).toBe(422)
    expect(json).toMatchObject({ errors: [{ location: `query.${name}` }] })
  })

  test.each(['abc', '1', `${'0'.repeat(36)}`, '%27%20OR%201%3D1'])(
    'id %s that is not a UUID is rejected',
    async (id) => {
      const { status, json } = await call('GET', `/notes/${id}`)
      expect(status).toBe(422)
      expect(json).toMatchObject({ errors: [{ location: 'path.id', message: 'Note id must be a UUID' }] })
    }
  )
})

describe('docs', () => {
  test('are off when docs is false, as in production', async () => {
    expect((await call('GET', '/openapi')).status).toBe(404)
    expect((await call('GET', '/openapi/json')).status).toBe(404)
  })
})
