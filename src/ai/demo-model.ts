import type { LanguageModelV4Prompt, LanguageModelV4StreamPart } from '@ai-sdk/provider'
import { simulateReadableStream } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'

const usage = {
  inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 0, text: 0, reasoning: 0 }
}

function lastUserText(prompt: LanguageModelV4Prompt) {
  const message = prompt.findLast((entry) => entry.role === 'user')
  if (message?.role !== 'user') return ''
  return message.content.map((part) => (part.type === 'text' ? part.text : '')).join(' ')
}

function toolResultText(prompt: LanguageModelV4Prompt) {
  const message = prompt.findLast((entry) => entry.role === 'tool')
  if (message?.role !== 'tool') return undefined
  const result = message.content.find((part) => part.type === 'tool-result')
  return result ? JSON.stringify(result.output) : undefined
}

function textParts(text: string): LanguageModelV4StreamPart[] {
  const words = text.split(/(?<= )/)
  return [
    { type: 'text-start', id: 'demo-text' },
    ...words.map((delta): LanguageModelV4StreamPart => ({ type: 'text-delta', id: 'demo-text', delta })),
    { type: 'text-end', id: 'demo-text' },
    { type: 'finish', usage, finishReason: { unified: 'stop', raw: 'stop' } }
  ]
}

function searchCall(query: string): LanguageModelV4StreamPart[] {
  return [
    { type: 'tool-call', toolCallId: 'demo-call', toolName: 'searchNotes', input: JSON.stringify({ query, limit: 3 }) },
    { type: 'finish', usage, finishReason: { unified: 'tool-calls', raw: 'tool_calls' } }
  ]
}

export function createDemoModel() {
  return new MockLanguageModelV4({
    provider: 'demo',
    modelId: 'demo-search-then-answer',
    doStream: async ({ prompt }) => {
      const found = toolResultText(prompt)
      const query = lastUserText(prompt).trim().split(/\s+/)[0] ?? ''
      const chunks = found
        ? textParts(`Demo model, no AI was called. searchNotes returned ${found}`)
        : searchCall(query || 'note')
      return { stream: simulateReadableStream({ chunks, initialDelayInMs: 100, chunkDelayInMs: 120 }) }
    }
  })
}
