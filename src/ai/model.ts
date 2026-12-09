import { createOpenRouter } from '@openrouter/ai-sdk-provider'
import type { LanguageModel } from 'ai'
import type { AiConfig } from '../env'

export async function createLanguageModel(config: AiConfig): Promise<LanguageModel | undefined> {
  switch (config.AI_PROVIDER) {
    case 'none':
      return undefined
    case 'mock': {
      const { createDemoModel } = await import('./demo-model')
      return createDemoModel()
    }
    case 'openrouter':
      return createOpenRouter({ apiKey: config.OPENROUTER_API_KEY }).chat(config.OPENROUTER_MODEL)
  }
}
