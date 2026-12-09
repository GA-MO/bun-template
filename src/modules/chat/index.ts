import { Elysia } from 'elysia'
import { problemDetails, problemRef } from '../../http/problem'
import { ChatModel } from './model'
import type { ChatService } from './service'

export const chatModule = (chat: ChatService) =>
  new Elysia({ prefix: '/chat', tags: ['Chat'] })
    .use(problemDetails)
    .post('', ({ body, request }) => chat.stream(body.messages, request.signal), {
      parse: 'json',
      body: ChatModel.body,
      detail: {
        summary: 'Chat with an assistant that can search notes',
        description:
          'Streams an AI SDK UI message stream as Server-Sent Events. Send the messages array that useChat from @ai-sdk/react keeps.',
        responses: {
          200: {
            description: 'AI SDK UI message stream',
            content: { 'text/event-stream': { schema: { type: 'string' } } }
          },
          422: problemRef('The messages are not valid AI SDK UI messages'),
          503: problemRef('AI is turned off on this server')
        }
      }
    })
