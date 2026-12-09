import { Elysia } from 'elysia'
import { problemDetails, problemRef } from '../../http/problem'
import { NoteList, NoteModel } from './model'
import type { NotesService } from './service'

export const notesModule = (notes: NotesService) =>
  new Elysia({ prefix: '/notes', tags: ['Notes'] })
    .use(problemDetails)
    .model({ Note: NoteModel.note, NoteList })
    .get('', ({ query }) => notes.list(query), {
      query: NoteModel.listQuery,
      response: { 200: 'NoteList', 422: 'Problem' },
      detail: { summary: 'List notes, newest first' }
    })
    .get('/:id', ({ params }) => notes.get(params.id), {
      params: NoteModel.params,
      response: { 200: 'Note', 404: 'Problem', 422: 'Problem' },
      detail: { summary: 'Get one note' }
    })
    .post('', ({ body, status }) => notes.create(body).then((note) => status(201, note)), {
      parse: 'json',
      body: NoteModel.create,
      response: { 201: 'Note', 422: 'Problem' },
      detail: { summary: 'Create a note' }
    })
    .put('/:id', ({ params, body }) => notes.replace(params.id, body), {
      params: NoteModel.params,
      parse: 'json',
      body: NoteModel.create,
      response: { 200: 'Note', 404: 'Problem', 422: 'Problem' },
      detail: { summary: 'Replace the title and body of a note' }
    })
    .delete(
      '/:id',
      async ({ params, set }) => {
        await notes.remove(params.id)
        set.status = 204
      },
      {
        params: NoteModel.params,
        detail: {
          summary: 'Delete a note',
          responses: {
            204: { description: 'The note was deleted' },
            404: problemRef('No note has this id'),
            422: problemRef('The id is not a UUID')
          }
        }
      }
    )
