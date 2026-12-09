import { afterAll, afterEach, expect, spyOn, test } from 'bun:test'
import type { LanguageModelV4StreamPart } from '@ai-sdk/provider'
import {
  AbstractChat,
  type ChatState,
  type ChatStatus,
  DefaultChatTransport,
  simulateReadableStream,
  type UIMessage
} from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { createTestDatabase } from '../../../scripts/local-postgres'
import { openAccess } from '../../../test/http'
import { createApp } from '../../app'
import { notes } from '../../db/schema'

const database = await createTestDatabase()
afterAll(() => database.stop())
await database.db.insert(notes).values({ title: 'Groceries', body: 'milk and eggs' })

const servers: { stop: () => unknown }[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.stop()))
})

function serve(model: MockLanguageModelV4) {
  const app = createApp({ db: database.db, model, docs: false, access: openAccess }).listen(0)
  servers.push(app)
  if (!app.server) throw new Error('the app did not start listening')
  return `http://localhost:${app.server.port}/chat`
}

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 }
}

function streamedCall(id: string, toolName: string, input: string): LanguageModelV4StreamPart[] {
  return [
    { type: 'tool-input-start', id, toolName },
    { type: 'tool-input-delta', id, delta: input },
    { type: 'tool-input-end', id },
    { type: 'tool-call', toolCallId: id, toolName, input },
    { type: 'finish', usage, finishReason: { unified: 'tool-calls', raw: 'tool_calls' } }
  ]
}

function answer(text: string): LanguageModelV4StreamPart[] {
  return [
    { type: 'text-start', id: 't1' },
    { type: 'text-delta', id: 't1', delta: text },
    { type: 'text-end', id: 't1' },
    { type: 'finish', usage, finishReason: { unified: 'stop', raw: 'stop' } }
  ]
}

function scripted(steps: LanguageModelV4StreamPart[][]) {
  let call = 0
  return new MockLanguageModelV4({
    doStream: async () => {
      const chunks = steps[call++]
      if (!chunks) throw new Error(`the script has no step ${call}`)
      return { stream: simulateReadableStream({ chunks }) }
    }
  })
}

class MemoryState implements ChatState<UIMessage> {
  status: ChatStatus = 'ready'
  error: Error | undefined = undefined
  messages: UIMessage[] = []
  pushMessage = (message: UIMessage) => {
    this.messages = [...this.messages, message]
  }
  popMessage = () => {
    this.messages = this.messages.slice(0, -1)
  }
  replaceMessage = (index: number, message: UIMessage) => {
    this.messages = this.messages.map((existing, i) => (i === index ? message : existing))
  }
  snapshot = <T>(thing: T): T => structuredClone(thing)
}

class Chat extends AbstractChat<UIMessage> {
  readonly memory: MemoryState
  readonly errors: string[]

  constructor(api: string) {
    const memory = new MemoryState()
    const errors: string[] = []
    super({
      state: memory,
      transport: new DefaultChatTransport({ api }),
      onError: (error) => errors.push(error.message)
    })
    this.memory = memory
    this.errors = errors
  }

  parts() {
    return this.memory.messages.map(({ role, parts }) => ({
      role,
      parts: parts.map((part) => ('state' in part ? `${part.type}:${part.state}` : part.type))
    }))
  }
}

test('useChat with the default transport chats over several turns, tool calls included', async () => {
  const model = scripted([
    streamedCall('call-1', 'searchNotes', '{"query":"milk"}'),
    answer('You need milk and eggs.'),
    answer('Anything else?')
  ])
  const chat = new Chat(serve(model))

  await chat.sendMessage({ text: 'What do I need to buy?' })
  await chat.sendMessage({ text: 'Thanks' })

  expect(chat.errors).toEqual([])
  expect(chat.status).toBe('ready')
  expect(chat.parts()).toEqual([
    { role: 'user', parts: ['text'] },
    {
      role: 'assistant',
      parts: ['step-start', 'tool-searchNotes:output-available', 'step-start', 'text:done']
    },
    { role: 'user', parts: ['text'] },
    { role: 'assistant', parts: ['step-start', 'text:done'] }
  ])
  const secondTurn = model.doStreamCalls[2]?.prompt ?? []
  expect(secondTurn.map(({ role }) => role)).toEqual(['system', 'user', 'assistant', 'tool', 'assistant', 'user'])
})

test('useChat regenerates the last answer', async () => {
  const model = scripted([answer('First try.'), answer('Second try.')])
  const chat = new Chat(serve(model))

  await chat.sendMessage({ text: 'hi' })
  await chat.regenerate()

  expect(chat.errors).toEqual([])
  expect(chat.memory.messages.at(-1)?.parts).toContainEqual(expect.objectContaining({ text: 'Second try.' }))
})

test('a chat where the model invented a tool name keeps working on the next turn', async () => {
  const model = scripted([
    streamedCall('call-1', 'multi_tool_use.parallel', '{"tool_uses":[]}'),
    answer('Let me try again.'),
    answer('Here you go.')
  ])
  const chat = new Chat(serve(model))
  const logged = spyOn(console, 'error').mockImplementation(() => undefined)

  await chat.sendMessage({ text: 'Find milk and eggs' })
  expect(logged).toHaveBeenCalled()
  logged.mockRestore()
  expect(chat.parts()[1]?.parts).toContain('tool-multi_tool_use.parallel:output-error')

  await chat.sendMessage({ text: 'Try again' })

  expect(chat.errors).toEqual([])
  expect(chat.status).toBe('ready')
  expect(chat.memory.messages.at(-1)?.parts).toContainEqual(expect.objectContaining({ text: 'Here you go.' }))
  const nextTurn = JSON.stringify(model.doStreamCalls[2]?.prompt)
  expect(nextTurn).not.toContain('multi_tool_use.parallel')
  expect(nextTurn).toContain('Let me try again.')
})
