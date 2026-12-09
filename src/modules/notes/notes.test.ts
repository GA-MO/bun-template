import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { createTestDatabase } from '../../../scripts/local-postgres'
import { client, openAccess } from '../../../test/http'
import { createApp } from '../../app'
import { NoteList, NoteModel } from './model'
import { createNotesService } from './service'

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

    const updated = await call('PUT', `/notes/${created.id}`, { title: 'ซื้อนม', body: 'three bottles' })
    expect(updated.status).toBe(200)
    expect(updated.json).toMatchObject({ id: created.id, title: 'ซื้อนม', body: 'three bottles' })

    const titleOnly = await call('PUT', `/notes/${created.id}`, { title: 'renamed' })
    expect(titleOnly.json).toMatchObject({ id: created.id, title: 'renamed', body: '' })
    expect((await call('PATCH', `/notes/${created.id}`, { title: 'x' })).status).toBe(404)

    expect((await call('DELETE', `/notes/${created.id}`)).status).toBe(204)
    expect((await call('GET', `/notes/${created.id}`)).status).toBe(404)
    expect((await call('DELETE', `/notes/${created.id}`)).status).toBe(404)
  })

  test('defaults body to an empty string', async () => {
    expect(await create('Title only')).toMatchObject({ body: '' })
  })

  test('returns an ID that sorts by creation time, as go-template does', async () => {
    const first = await create('first')
    const second = await create('second')
    expect(first.id[14]).toBe('7')
    expect(second.id > first.id).toBe(true)
  })
})

describe('notes search for the chat tool', () => {
  test('matches title or body in any case, treats % and _ as plain text, and counts every match', async () => {
    const service = createNotesService(database.db)
    for (const [title, body] of [
      ['100% done', ''],
      ['100 done', ''],
      ['snake_case', 'x'],
      ['other', 'body mentions DONE']
    ]) {
      await create(title ?? '', body)
    }
    expect((await service.search('100%', 5)).notes.map((note) => note.title)).toEqual(['100% done'])
    expect((await service.search('e_c', 5)).notes.map((note) => note.title)).toEqual(['snake_case'])
    const capped = await service.search('done', 2)
    expect(capped.notes.map((note) => note.title)).toEqual(['other', '100 done'])
    expect(capped.total).toBe(3)
  })
})

const cursorMessage = 'pass nextCursor from the previous page unchanged, or leave cursor out for the first page'

describe('notes list pages with cursor and limit, as go-template does', () => {
  async function list(query: string) {
    const { status, json } = await call('GET', `/notes${query}`)
    expect(status).toBe(200)
    return NoteList.parse(json)
  }

  test('walks every note newest first and leaves out nextCursor on the last page', async () => {
    for (const title of ['one', 'two', 'three', 'four', 'five']) await create(title)
    const first = await list('?limit=2')
    expect(first.items.map((note) => note.title)).toEqual(['five', 'four'])
    expect(first.nextCursor).toMatch(/^[A-Za-z0-9_-]{22}$/)
    const second = await list(`?limit=2&cursor=${first.nextCursor}`)
    expect(second.items.map((note) => note.title)).toEqual(['three', 'two'])
    const last = await list(`?limit=2&cursor=${second.nextCursor}`)
    expect(last.items.map((note) => note.title)).toEqual(['one'])
    expect(last).not.toHaveProperty('nextCursor')
  })

  test('uses 20 per page and the first page when cursor and limit are left out or empty', async () => {
    for (let i = 0; i < 21; i++) await create(`note ${i}`)
    expect((await list('')).items).toHaveLength(20)
    expect((await list('?cursor=')).items[0]?.title).toBe('note 20')
    expect((await list('?limit=')).items).toHaveLength(20)
  })

  test.each(['%2B2', '02'])('reads ?limit=%s as 2, as Go does', async (raw) => {
    for (const title of ['one', 'two', 'three']) await create(title)
    expect((await list(`?limit=${raw}`)).items).toHaveLength(2)
  })

  test('keeps paging after the note the cursor points at is deleted', async () => {
    for (const title of ['one', 'two', 'three']) await create(title)
    const first = await list('?limit=1')
    const [newest] = first.items
    if (!newest) throw new Error('no notes listed')
    expect((await call('DELETE', `/notes/${newest.id}`)).status).toBe(204)
    expect((await list(`?limit=1&cursor=${first.nextCursor}`)).items.map((note) => note.title)).toEqual(['two'])
  })

  test('reads a cursor go-template wrote for the same note', async () => {
    const note = await create('shared')
    const goCursor = Buffer.from(note.id.replaceAll('-', ''), 'hex').toString('base64url')
    await create('newer')
    const { items } = await list(`?cursor=${goCursor}`)
    expect(items).toEqual([])
  })

  test('returns an empty list with no nextCursor when there are no notes', async () => {
    expect(await list('')).toEqual({ items: [] })
  })

  test.each([
    ['limit=0', 'query.limit'],
    ['limit=-1', 'query.limit'],
    ['limit=1.5', 'query.limit'],
    ['limit=ten', 'query.limit'],
    ['limit=101', 'query.limit'],
    ['limit=99999999999999999999', 'query.limit'],
    ['limit=1&limit=2', 'query.limit']
  ])('rejects ?%s', async (query, location) => {
    const { status, json } = await call('GET', `/notes?${query}`)
    expect(status).toBe(422)
    expect(json).toMatchObject({ errors: [{ location }] })
  })

  test.each(['1e1', '0x10', '5.0', '%205', '%20', '-', '%2B', '99999999999999999999'])(
    'answers ?limit=%s with the invalid integer message go-template sends',
    async (raw) => {
      const { status, json } = await call('GET', `/notes?limit=${raw}`)
      expect(status).toBe(422)
      expect(json).toMatchObject({ errors: [{ location: 'query.limit', message: 'invalid integer' }] })
    }
  )

  test.each([
    ['not-a-cursor', 'not-a-cursor'],
    ['AAAA', 'AAAA'],
    ['AAAAAAAAAAAAAAAAAAAAAA%3D%3D', 'AAAAAAAAAAAAAAAAAAAAAA=='],
    ['AAAAAAAAAAAAAAAAAAAAAAA', 'AAAAAAAAAAAAAAAAAAAAAAA'],
    ['AAAAAAAAAAAAAAAAAAAA%2B%2F', 'AAAAAAAAAAAAAAAAAAAA+/'],
    ['%00', '\u0000'],
    ['a&cursor=b', 'a']
  ])('rejects cursor %s with the message go-template sends', async (raw, value) => {
    const { status, json } = await call('GET', `/notes?cursor=${raw}`)
    expect(status).toBe(422)
    expect(json).toMatchObject({ errors: [{ location: 'query.cursor', message: cursorMessage }] })
    if (!raw.includes('&')) expect(json).toMatchObject({ errors: [{ value }] })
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
    expect(json).toMatchObject({
      title: 'Bad Request',
      status: 400,
      errors: [{ location: 'body', message: expect.any(String) }]
    })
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
    expect(await response.json()).toMatchObject({
      title: 'Unsupported Media Type',
      status: 415,
      errors: [{ location: 'body', message: `unknown content type: ${type || 'none'}`, value: body }]
    })
  })

  test('a route that does not exist is a 404 problem', async () => {
    const { status, json } = await call('GET', '/nope')
    expect(status).toBe(404)
    expect(json).toMatchObject({ detail: 'No route matches GET /nope.' })
  })

  const badBodies: [string, unknown, string][] = [
    ['missing title', {}, 'body'],
    ['title is a number', { title: 42 }, 'body.title'],
    ['title is null', { title: null }, 'body.title'],
    ['title over 200 chars', { title: 'x'.repeat(201) }, 'body.title'],
    ['body over 10,000 chars', { title: 'ok', body: 'x'.repeat(10_001) }, 'body.body'],
    ['misspelled field', { title: 'ok', titel: 'typo' }, 'body.titel'],
    ['a NUL character in the title', { title: 'a\u0000b' }, 'body.title'],
    ['a NUL character in the body', { title: 'ok', body: 'a\u0000b' }, 'body.body'],
    ['an array instead of an object', [{ title: 'ok' }], 'body']
  ]
  test.each(badBodies)('create rejects %s', async (_, body, location) => {
    const { status, json } = await call('POST', '/notes', body)
    expect(status).toBe(422)
    expect(json).toMatchObject({ errors: [{ location }] })
  })

  test('names a missing field and an unknown field the way go-template does', async () => {
    expect((await call('POST', '/notes', { body: 'x' })).json).toMatchObject({
      errors: [{ location: 'body', message: 'expected required property title to be present', value: { body: 'x' } }]
    })
    expect((await call('POST', '/notes', { title: 'a', pinned: true, color: 'red' })).json).toMatchObject({
      errors: [
        { location: 'body.pinned', message: 'unexpected property', value: { title: 'a', pinned: true, color: 'red' } },
        { location: 'body.color', message: 'unexpected property' }
      ]
    })
  })

  test('answers a body with 50,000 unknown keys quickly with at most 20 entries', async () => {
    const body = Object.fromEntries([['title', 'a'], ...Array.from({ length: 50_000 }, (_, i) => [`k${i}`, 0])])
    const started = performance.now()
    const { status, json } = await call('POST', '/notes', body)
    expect(performance.now() - started).toBeLessThan(2000)
    expect(status).toBe(422)
    const { errors } = z.object({ errors: z.array(z.record(z.string(), z.unknown())) }).parse(json)
    expect(errors).toHaveLength(20)
    expect(errors[0]).toStrictEqual({ location: 'body.k0', message: 'unexpected property' })
  })

  test('reports an unknown key made of digits as body.<key>, as Huma does', async () => {
    expect((await call('POST', '/notes', { title: 'a', 123: 1 })).json).toMatchObject({
      errors: [{ location: 'body.123', message: 'unexpected property' }]
    })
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

  test('a replace without a title says the title is required', async () => {
    const note = await create('keep')
    const { status, json } = await call('PUT', `/notes/${note.id}`, { body: 'x' })
    expect(status).toBe(422)
    expect(json).toMatchObject({
      errors: [{ location: 'body', message: 'expected required property title to be present' }]
    })
  })

  test('replacing a missing note is 404', async () => {
    const { status } = await call('PUT', '/notes/0b9d6c1e-3f3c-4a51-9d3e-5d6b1f0a2c11', { title: 'x' })
    expect(status).toBe(404)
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
