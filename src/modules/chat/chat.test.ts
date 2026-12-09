import { afterAll, describe, expect, test } from 'bun:test'
import type { LanguageModelV4StreamPart } from '@ai-sdk/provider'
import { simulateReadableStream } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { createTestDatabase } from '../../../scripts/local-postgres'
import { createApp } from '../../app'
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
    const response = await post(createApp({ db: database.db, model, docs: false }), userAsks('What do I need to buy?'))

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
    const response = await post(createApp({ db: database.db, model, docs: false }), userAsks('hi'))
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
    const response = await post(createApp({ db: database.db, model, docs: false }), userAsks('find nothing'))
    expect(response.status).toBe(200)
    const types = events(await response.text()).map((part) =>
      typeof part === 'object' && part !== null && 'type' in part ? part.type : undefined
    )
    expect(types).toContain('tool-input-error')
    expect(types).not.toContain('tool-output-available')
  })

  test('is a 503 problem with the setting to change when no model is configured', async () => {
    const response = await post(createApp({ db: database.db, model: undefined, docs: false }), userAsks('hi'))
    expect(response.status).toBe(503)
    expect(response.headers.get('content-type')).toBe('application/problem+json')
    expect(await response.json()).toMatchObject({
      type: 'urn:problem:unavailable',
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
    ['an unknown top-level field', { ...userAsks('hi'), model: 'gpt-5' }]
  ]
  test.each(badBodies)('rejects %s with a 422 before calling the model', async (_, body) => {
    const model = scriptedModel()
    const response = await post(createApp({ db: database.db, model, docs: false }), body)
    expect(response.status).toBe(422)
    expect(model.doStreamCalls).toHaveLength(0)
  })

  test('rejects a text part without text through the AI SDK validator', async () => {
    const model = scriptedModel()
    const response = await post(createApp({ db: database.db, model, docs: false }), {
      messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text' }] }]
    })
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({ detail: expect.stringContaining('not valid AI SDK UI messages') })
    expect(model.doStreamCalls).toHaveLength(0)
  })
})
