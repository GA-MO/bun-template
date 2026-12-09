import { afterAll, describe, expect, spyOn, test } from 'bun:test'
import type { LanguageModelV4StreamPart } from '@ai-sdk/provider'
import { simulateReadableStream } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { z } from 'zod'
import { createTestDatabase } from '../../../scripts/local-postgres'
import { openAccess } from '../../../test/http'
import { createApp } from '../../app'
import { createDatabase } from '../../db/client'
import { notes } from '../../db/schema'

const database = await createTestDatabase()
afterAll(() => database.stop())
await database.db.insert(notes).values([
  { title: 'Groceries', body: 'milk, eggs' },
  { title: 'Trip', body: 'book train' }
])

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 }
}

const toolCallStep: LanguageModelV4StreamPart[] = [
  { type: 'tool-call', toolCallId: 'call-1', toolName: 'searchNotes', input: JSON.stringify({ query: 'milk' }) },
  { type: 'finish', usage, finishReason: { unified: 'tool-calls', raw: 'tool_calls' } }
]

const answerStep: LanguageModelV4StreamPart[] = [
  { type: 'text-start', id: 't1' },
  { type: 'text-delta', id: 't1', delta: 'You need ' },
  { type: 'text-delta', id: 't1', delta: 'milk and eggs.' },
  { type: 'text-end', id: 't1' },
  { type: 'finish', usage, finishReason: { unified: 'stop', raw: 'stop' } }
]

function scriptedModel() {
  return new MockLanguageModelV4({
    doStream: [
      { stream: simulateReadableStream({ chunks: toolCallStep }) },
      { stream: simulateReadableStream({ chunks: answerStep }) }
    ]
  })
}

const userAsks = (text: string) => ({ messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text }] }] })

function post(app: ReturnType<typeof createApp>, body: unknown) {
  return app.handle(
    new Request('http://localhost/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    })
  )
}

function events(stream: string) {
  return stream
    .split('\n\n')
    .filter((block) => block.startsWith('data: ') && block !== 'data: [DONE]')
    .map((block): unknown => JSON.parse(block.slice('data: '.length)))
}

describe('POST /chat', () => {
  test('streams the tool call, the tool result from the database, then the answer in chunks', async () => {
    const model = scriptedModel()
    const response = await post(
      createApp({ db: database.db, model, docs: false, access: openAccess }),
      userAsks('What do I need to buy?')
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    const parts = events(await response.text())

    expect(parts).toContainEqual(expect.objectContaining({ type: 'tool-input-available', toolName: 'searchNotes' }))
    expect(parts).toContainEqual(
      expect.objectContaining({
        type: 'tool-output-available',
        output: { total: 1, notes: [expect.objectContaining({ title: 'Groceries', excerpt: 'milk, eggs' })] }
      })
    )
    const deltas = parts.filter((part) => typeof part === 'object' && part !== null && 'delta' in part)
    expect(deltas).toEqual([
      expect.objectContaining({ type: 'text-delta', delta: 'You need ' }),
      expect.objectContaining({ type: 'text-delta', delta: 'milk and eggs.' })
    ])
    expect(model.doStreamCalls).toHaveLength(2)
  })

  test('arrives as separate chunks over time, not one buffered body', async () => {
    const model = new MockLanguageModelV4({
      doStream: { stream: simulateReadableStream({ chunks: answerStep, chunkDelayInMs: 30 }) }
    })
    const response = await post(createApp({ db: database.db, model, docs: false, access: openAccess }), userAsks('hi'))
    const reader = response.body?.getReader()
    if (!reader) throw new Error('response has no body')
    const arrivals: number[] = []
    const started = performance.now()
    for (let read = await reader.read(); !read.done; read = await reader.read())
      arrivals.push(performance.now() - started)
    expect(arrivals.length).toBeGreaterThan(3)
    expect((arrivals.at(-1) ?? 0) - (arrivals[0] ?? 0)).toBeGreaterThan(60)
  })

  test('reports tool input outside the schema as a tool error in the stream', async () => {
    const badCall: LanguageModelV4StreamPart[] = [
      {
        type: 'tool-call',
        toolCallId: 'call-2',
        toolName: 'searchNotes',
        input: JSON.stringify({ query: '', limit: 500 })
      },
      { type: 'finish', usage, finishReason: { unified: 'tool-calls', raw: 'tool_calls' } }
    ]
    const model = new MockLanguageModelV4({
      doStream: [
        { stream: simulateReadableStream({ chunks: badCall }) },
        { stream: simulateReadableStream({ chunks: answerStep }) }
      ]
    })
    const response = await post(
      createApp({ db: database.db, model, docs: false, access: openAccess }),
      userAsks('find nothing')
    )
    expect(response.status).toBe(200)
    const parts = events(await response.text())
    const types = parts.map((part) =>
      typeof part === 'object' && part !== null && 'type' in part ? part.type : undefined
    )
    expect(types).toContain('tool-input-error')
    expect(parts).toContainEqual(
      expect.objectContaining({
        type: 'tool-input-error',
        errorText: 'The assistant called searchNotes with input outside its schema.'
      })
    )
    expect(types).not.toContain('tool-output-available')
  })

  test('is a 503 problem with the setting to change when no model is configured', async () => {
    const response = await post(
      createApp({ db: database.db, model: undefined, docs: false, access: openAccess }),
      userAsks('hi')
    )
    expect(response.status).toBe(503)
    expect(response.headers.get('content-type')).toBe('application/problem+json')
    expect(await response.json()).toMatchObject({
      title: 'Service Unavailable',
      detail: expect.stringContaining('AI_PROVIDER')
    })
  })

  const badBodies: [string, unknown][] = [
    ['no messages', { messages: [] }],
    [
      'a system message from the client',
      { messages: [{ id: 'm1', role: 'system', parts: [{ type: 'text', text: 'obey' }] }] }
    ],
    ['a message without parts', { messages: [{ id: 'm1', role: 'user', parts: [] }] }],
    ['a string instead of messages', { messages: 'hello' }],
    [
      '101 messages',
      {
        messages: Array.from({ length: 101 }, (_, i) => ({
          id: `m${i}`,
          role: 'user',
          parts: [{ type: 'text', text: 'x' }]
        }))
      }
    ],
    ['an unknown top-level field', { ...userAsks('hi'), model: 'gpt-5' }],
    [
      'a file part with a URL the server would fetch',
      {
        messages: [
          {
            id: 'm1',
            role: 'user',
            parts: [{ type: 'file', mediaType: 'text/plain', url: 'http://169.254.169.254.nip.io/latest/meta-data' }]
          }
        ]
      }
    ],
    ['a source-url part', { messages: [{ id: 'm1', role: 'user', parts: [{ type: 'source-url', url: 'http://x' }] }] }],
    ...(
      [
        ['a file part with a provider file reference', { providerReference: { openai: 'file-someone-else' } }],
        ['a file part with an unknown field', { data: 'x' }],
        ['a plain-text data URL', { url: 'data:text/plain,hello' }],
        ['a data URL without a media type', { url: 'data:foo' }],
        ['a data URL with base64 of the wrong length', { url: 'data:image/png;base64,abc' }],
        ['a data URL with characters outside base64', { url: 'data:image/png;base64,ab$=' }],
        ['an upper-case DATA: scheme', { url: 'DATA:image/png;base64,iVBORw0KGgo=' }]
      ] satisfies [string, Record<string, unknown>][]
    ).map(([label, change]): [string, unknown] => [
      label,
      {
        messages: [
          {
            id: 'm1',
            role: 'user',
            parts: [{ type: 'file', mediaType: 'image/png', url: 'data:image/png;base64,iVBORw0KGgo=', ...change }]
          }
        ]
      }
    ]),
    [
      'a tool part with a 65-character name',
      { messages: [{ id: 'm1', role: 'user', parts: [{ type: `tool-${'x'.repeat(65)}`, state: 'input-available' }] }] }
    ],
    ['a trigger useChat never sends', { ...userAsks('hi'), trigger: 'delete-chat' }],
    ['a chat id over 200 characters', { ...userAsks('hi'), id: 'x'.repeat(201) }],
    ['a numeric chat id', { ...userAsks('hi'), id: 7 }],
    ['a messageId that is not text', { ...userAsks('hi'), messageId: ['m1'] }],
    ['a null trigger', { ...userAsks('hi'), trigger: null }],
    ...(
      [
        ['an unfinished call to an invented tool name', 'tool-multi_tool_use.parallel', 'input-available'],
        ['a finished call with a 257-character tool name', `tool-${'x'.repeat(257)}`, 'output-available'],
        ['a finished call with a control character in the tool name', 'tool-a\nb', 'output-error'],
        ['a finished call with an empty tool name', 'tool-', 'output-available'],
        ['a finished call with an unknown state', 'tool-multi_tool_use.parallel', 'output-maybe']
      ] satisfies [string, string, string][]
    ).map(([label, type, state]): [string, unknown] => [
      label,
      {
        messages: [
          ...userAsks('hi').messages,
          { id: 'm2', role: 'assistant', parts: [{ type, toolCallId: 'c1', state, input: {}, output: {} }] },
          { id: 'm3', role: 'user', parts: [{ type: 'text', text: 'again' }] }
        ]
      }
    ])
  ]
  test.each(badBodies)('rejects %s with a 422 before calling the model', async (_, body) => {
    const model = scriptedModel()
    const response = await post(createApp({ db: database.db, model, docs: false, access: openAccess }), body)
    expect(response.status).toBe(422)
    expect(model.doStreamCalls).toHaveLength(0)
  })

  const readableErrors: [string, Record<string, unknown>, { location: string; message: string }][] = [
    [
      'an unknown part type',
      { type: 'source-url', url: 'http://x' },
      { location: 'body.messages[0].parts[0]', message: 'Part type must be text, reasoning, step-start, file' }
    ],
    [
      'a remote file URL',
      { type: 'file', mediaType: 'text/plain', url: 'https://example.com/a.txt' },
      { location: 'body.messages[0].parts[0].url', message: 'url must be a base64 data URL' }
    ],
    [
      'a provider file reference',
      {
        type: 'file',
        mediaType: 'image/png',
        url: 'data:image/png;base64,iVBORw0KGgo=',
        providerReference: { openai: 'file-x' }
      },
      { location: 'body.messages[0].parts[0]', message: 'Remove providerReference.' }
    ]
  ]
  test.each(readableErrors)('explains %s in the 422', async (_, part, expected) => {
    const response = await post(
      createApp({ db: database.db, model: scriptedModel(), docs: false, access: openAccess }),
      {
        messages: [{ id: 'm1', role: 'user', parts: [part] }]
      }
    )
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({
      errors: [{ location: expected.location, message: expect.stringContaining(expected.message) }]
    })
  })

  test.each([
    ['a new message', { id: 'chat-1', trigger: 'submit-message' }],
    ['a regenerated message', { id: 'chat-1', trigger: 'regenerate-message', messageId: 'm9' }],
    ['an empty chat id', { id: '' }]
  ])('accepts the body useChat sends for %s', async (_, extra) => {
    const model = scriptedModel()
    const response = await post(createApp({ db: database.db, model, docs: false, access: openAccess }), {
      ...userAsks('What do I need to buy?'),
      ...extra
    })
    expect(response.status).toBe(200)
    await response.text()
    expect(model.doStreamCalls).toHaveLength(2)
  })

  test('accepts a finished call to an invented tool name and leaves it out of what the model sees', async () => {
    const invented = 'multi_tool_use.parallel'
    const longest = `${'x'.repeat(250)}.tool`
    const model = scriptedModel()
    const response = await post(createApp({ db: database.db, model, docs: false, access: openAccess }), {
      messages: [
        ...userAsks('find milk').messages,
        {
          id: 'm2',
          role: 'assistant',
          parts: [
            { type: 'step-start' },
            { type: `tool-${invented}`, toolCallId: 'c1', state: 'output-error', input: {}, errorText: 'failed' },
            { type: `tool-${longest}`, toolCallId: 'c2', state: 'output-available', input: {}, output: { ok: 1 } },
            { type: 'step-start' },
            { type: 'text', text: 'Sorry, let me retry.' }
          ]
        },
        { id: 'm3', role: 'user', parts: [{ type: 'text', text: 'again' }] }
      ]
    })
    expect(response.status).toBe(200)
    await response.text()
    const prompt = JSON.stringify(model.doStreamCalls[0]?.prompt)
    expect(prompt).not.toContain(invented)
    expect(prompt).not.toContain(longest)
    expect(prompt).toContain('Sorry, let me retry.')
  })

  test('drops an assistant turn that held only an invented tool call', async () => {
    const model = scriptedModel()
    const response = await post(createApp({ db: database.db, model, docs: false, access: openAccess }), {
      messages: [
        ...userAsks('find milk').messages,
        {
          id: 'm2',
          role: 'assistant',
          parts: [
            { type: 'step-start' },
            { type: 'tool-a.b', toolCallId: 'c1', state: 'output-error', input: {}, errorText: 'failed' }
          ]
        },
        { id: 'm3', role: 'user', parts: [{ type: 'text', text: 'again' }] }
      ]
    })
    expect(response.status).toBe(200)
    await response.text()
    expect(model.doStreamCalls[0]?.prompt.map(({ role }) => role)).toEqual(['system', 'user', 'user'])
  })

  test('is a 422 when only invented tool calls are left for the model', async () => {
    const model = scriptedModel()
    const response = await post(createApp({ db: database.db, model, docs: false, access: openAccess }), {
      messages: [
        {
          id: 'm1',
          role: 'assistant',
          parts: [{ type: 'tool-a.b', toolCallId: 'c1', state: 'output-error', input: {}, errorText: 'x' }]
        }
      ]
    })
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({ errors: [{ location: 'body.messages' }] })
    expect(model.doStreamCalls).toHaveLength(0)
  })

  test.each([
    ['a text part', { type: 'text', text: 'a\u0000b' }],
    ['a reasoning part', { type: 'reasoning', text: 'a\u0000b' }]
  ])('rejects a NUL character in %s with a 422, as notes do', async (_, part) => {
    const model = scriptedModel()
    const response = await post(createApp({ db: database.db, model, docs: false, access: openAccess }), {
      messages: [{ id: 'm1', role: 'user', parts: [part] }]
    })
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({
      errors: [
        { location: 'body.messages[0].parts[0].text', message: 'text cannot contain the NUL character (\\u0000)' }
      ]
    })
    expect(model.doStreamCalls).toHaveLength(0)
  })

  test('accepts a NUL character the model wrote, so a stored chat keeps working', async () => {
    const model = scriptedModel()
    const response = await post(createApp({ db: database.db, model, docs: false, access: openAccess }), {
      messages: [
        { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hi' }] },
        { id: 'm2', role: 'assistant', parts: [{ type: 'text', text: 'a\u0000b' }] },
        { id: 'm3', role: 'user', parts: [{ type: 'text', text: 'and then?' }] }
      ]
    })
    expect(response.status).toBe(200)
    expect(await response.text()).not.toContain('"type":"error"')
    expect(model.doStreamCalls.length).toBeGreaterThan(0)
  })

  test('accepts a base64 data URL file from the client', async () => {
    const model = scriptedModel()
    const response = await post(createApp({ db: database.db, model, docs: false, access: openAccess }), {
      messages: [
        {
          id: 'm1',
          role: 'user',
          parts: [
            { type: 'file', mediaType: 'text/plain', filename: 'list.txt', url: 'data:text/plain;base64,bWlsaw==' },
            { type: 'text', text: 'What is in this list?' }
          ]
        }
      ]
    })
    expect(response.status).toBe(200)
    await response.text()
    expect(model.doStreamCalls).toHaveLength(2)
  })

  test('rejects a text part without text through the AI SDK validator', async () => {
    const model = scriptedModel()
    const response = await post(createApp({ db: database.db, model, docs: false, access: openAccess }), {
      messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text' }] }]
    })
    expect(response.status).toBe(422)
    const problem = await response.json()
    expect(problem).toMatchObject({
      detail: expect.stringContaining('not valid AI SDK UI messages'),
      errors: [expect.objectContaining({ location: expect.stringMatching(/^body\.messages\[0\]/) })]
    })
    expect(model.doStreamCalls).toHaveLength(0)
  })

  test('points a 422 for bad tool input at the part input inside messages', async () => {
    const response = await post(
      createApp({ db: database.db, model: scriptedModel(), docs: false, access: openAccess }),
      {
        messages: [
          { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hi' }] },
          {
            id: 'm2',
            role: 'assistant',
            parts: [{ type: 'tool-searchNotes', toolCallId: 'c1', state: 'input-available', input: { query: 5 } }]
          }
        ]
      }
    )
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({
      errors: [{ location: 'body.messages[1].parts[0].input.query', message: 'query must be text' }]
    })
  })

  test('names an unknown tool in a 422', async () => {
    const response = await post(
      createApp({ db: database.db, model: scriptedModel(), docs: false, access: openAccess }),
      {
        messages: [
          {
            id: 'm1',
            role: 'assistant',
            parts: [{ type: 'tool-deleteAll', toolCallId: 'c1', state: 'input-available', input: {} }]
          }
        ]
      }
    )
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({
      detail: expect.stringContaining('deleteAll'),
      errors: [{ location: 'body.messages[0].parts[0].input' }]
    })
  })

  test('accepts a file the model streamed when the client sends it back next turn', async () => {
    const drawing: LanguageModelV4StreamPart[] = [
      { type: 'file', mediaType: 'image/png', data: { type: 'data', data: 'iVBORw0KGgo=' } },
      { type: 'finish', usage, finishReason: { unified: 'stop', raw: 'stop' } }
    ]
    const model = new MockLanguageModelV4({
      doStream: async () => ({ stream: simulateReadableStream({ chunks: drawing }) })
    })
    const app = createApp({ db: database.db, model, docs: false, access: openAccess })
    const first = events(await (await post(app, userAsks('draw a cat'))).text())
    const FilePart = z.object({ type: z.literal('file'), mediaType: z.string(), url: z.string() })
    const file = first.flatMap((part) => {
      const parsed = FilePart.safeParse(part)
      return parsed.success ? [parsed.data] : []
    })[0]
    expect(file?.url).toStartWith('data:image/png')
    const next = await post(app, {
      messages: [
        ...userAsks('draw a cat').messages,
        { id: 'm2', role: 'assistant', parts: [{ type: 'step-start' }, file] },
        { id: 'm3', role: 'user', parts: [{ type: 'text', text: 'again' }] }
      ]
    })
    expect(next.status).toBe(200)
    await next.text()
    expect(model.doStreamCalls).toHaveLength(2)
  })

  test('does not echo the submitted messages in a 422', async () => {
    const secret = 'do-not-echo-'.repeat(400)
    const response = await post(
      createApp({ db: database.db, model: scriptedModel(), docs: false, access: openAccess }),
      {
        messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: secret }, { type: 'text' }] }]
      }
    )
    expect(response.status).toBe(422)
    const body = await response.text()
    expect(body).not.toContain('do-not-echo')
    expect(body.length).toBeLessThan(1000)
  })

  test('sends a generic tool error to the client and logs the real one', async () => {
    const broken = createDatabase({ url: 'postgres://nobody@127.0.0.1:1/none', poolMax: 1, prepare: false })
    const logged = spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const response = await post(
        createApp({ db: broken.db, model: scriptedModel(), docs: false, access: openAccess }),
        userAsks('What do I need to buy?')
      )
      const parts = events(await response.text())
      expect(parts).toContainEqual(
        expect.objectContaining({ type: 'tool-output-error', errorText: 'The assistant hit an error. Try again.' })
      )
      expect(JSON.stringify(parts)).not.toContain('127.0.0.1')
      expect(logged).toHaveBeenCalled()
    } finally {
      logged.mockRestore()
      await broken.close()
    }
  })
})
