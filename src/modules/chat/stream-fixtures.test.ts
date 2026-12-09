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
const broken = createDatabase({ url: 'postgres://nobody@127.0.0.1:1/none', poolMax: 1, prepare: false })
afterAll(async () => {
  await broken.close()
  await database.stop()
})
await database.db.insert(notes).values({ title: 'Groceries', body: 'milk and eggs' })

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 }
}

function toolCall(id: string, toolName: string, input: string): LanguageModelV4StreamPart[] {
  const half = Math.floor(input.length / 2)
  return [
    { type: 'tool-input-start', id, toolName },
    { type: 'tool-input-delta', id, delta: input.slice(0, half) },
    { type: 'tool-input-delta', id, delta: input.slice(half) },
    { type: 'tool-input-end', id },
    { type: 'tool-call', toolCallId: id, toolName, input },
    { type: 'finish', usage, finishReason: { unified: 'tool-calls', raw: 'tool_calls' } }
  ]
}

const answer: LanguageModelV4StreamPart[] = [
  { type: 'text-start', id: 't1' },
  { type: 'text-delta', id: 't1', delta: 'You need ' },
  { type: 'text-delta', id: 't1', delta: 'milk ' },
  { type: 'text-delta', id: 't1', delta: 'and eggs.' },
  { type: 'text-end', id: 't1' },
  { type: 'finish', usage, finishReason: { unified: 'stop', raw: 'stop' } }
]

const brokenAnswer: LanguageModelV4StreamPart[] = [
  { type: 'text-start', id: 't1' },
  { type: 'text-delta', id: 't1', delta: 'You need ' },
  { type: 'text-delta', id: 't1', delta: 'milk ' },
  { type: 'error', error: new Error('connection reset') }
]

const refused = 'refused'
type Step = LanguageModelV4StreamPart[] | typeof refused
type Scenario = { steps: Step[]; toolFails?: true }

const scenarios: Record<string, Scenario> = {
  'tool-then-answer': { steps: [toolCall('call-1', 'searchNotes', '{"query":"milk"}'), answer] },
  'tool-input-outside-schema': { steps: [toolCall('call-1', 'searchNotes', '{"query":"","limit":500}'), answer] },
  'tool-input-not-json': { steps: [toolCall('call-1', 'searchNotes', '{"query":'), answer] },
  'unknown-tool': { steps: [toolCall('call-1', 'deleteEverything', '{}'), answer] },
  'tool-fails': { steps: [toolCall('call-1', 'searchNotes', '{"query":"milk"}'), answer], toolFails: true },
  'model-fails-mid-answer': { steps: [toolCall('call-1', 'searchNotes', '{"query":"milk"}'), brokenAnswer] },
  'step-limit': {
    steps: Array.from({ length: 6 }, (_, i) => toolCall(`call-${i}`, 'searchNotes', '{"query":"milk"}'))
  },
  'model-refuses-request': { steps: [refused] },
  'model-refuses-second-request': { steps: [toolCall('call-1', 'searchNotes', '{"query":"milk"}'), refused] }
}

const Chunk = z.record(z.string(), z.unknown())
const comparedValues = ['errorText', 'finishReason', 'dynamic']
const repeatable = new Set(['text-delta', 'tool-input-delta'])

function shape(stream: string) {
  const shapes: string[] = []
  for (const block of stream.split('\n\n')) {
    if (!block.startsWith('data: ') || block === 'data: [DONE]') continue
    const chunk = Chunk.parse(JSON.parse(block.slice('data: '.length)))
    const values = comparedValues.flatMap((key) => (key in chunk ? [`${key}=${String(chunk[key])}`] : []))
    const line = [`${String(chunk['type'])}[${Object.keys(chunk).sort().join(' ')}]`, ...values].join(' ')
    if (shapes.at(-1) === line && repeatable.has(String(chunk['type']))) continue
    shapes.push(line)
  }
  return shapes
}

const sentHeaders = ['content-type', 'cache-control', 'x-vercel-ai-ui-message-stream', 'x-accel-buffering']

async function fixture(name: string) {
  const raw = await Bun.file(new URL(`testdata/aisdk/${name}.sse`, import.meta.url)).text()
  const [head = '', ...rest] = raw.split('\n\n')
  const headers = new Headers(
    head.split('\n').map((line): [string, string] => {
      const [key = '', ...value] = line.split(': ')
      return [key, value.join(': ')]
    })
  )
  return { headers, chunks: shape(rest.join('\n\n')) }
}

describe('POST /chat streams what go-template records from the AI SDK', () => {
  test.each(Object.entries(scenarios))('%s', async (name, { steps, toolFails }) => {
    let call = 0
    const model = new MockLanguageModelV4({
      doStream: async () => {
        const step = steps[call++]
        if (!step || step === refused) throw new Error('400 the model refuses this request')
        return { stream: simulateReadableStream({ chunks: step }) }
      }
    })
    const logged = spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const app = createApp({ db: toolFails ? broken.db : database.db, model, docs: false, access: openAccess })
      const response = await app.handle(
        new Request('http://localhost/chat', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hi' }] }] })
        })
      )
      const want = await fixture(name)
      expect(response.status).toBe(200)
      for (const header of sentHeaders) expect(response.headers.get(header)).toBe(want.headers.get(header))
      expect(shape(await response.text())).toEqual(want.chunks)
    } finally {
      logged.mockRestore()
    }
  })
})
