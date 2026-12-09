import { z } from 'zod'

const Mode = z.enum(['development', 'test', 'production'], 'Set NODE_ENV to development, test or production')

const Ai = z.discriminatedUnion('AI_PROVIDER', [
  z.object({ AI_PROVIDER: z.literal('none') }),
  z.object({ AI_PROVIDER: z.literal('mock') }),
  z.object({
    AI_PROVIDER: z.literal('openrouter'),
    OPENROUTER_API_KEY: z.string().min(1),
    OPENROUTER_MODEL: z.string().min(1)
  })
])

const Base = z.object({
  NODE_ENV: Mode,
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  DATABASE_PREPARE: z.stringbool().default(true)
})

const Env = z.intersection(Base, Ai).refine((env) => !(env.NODE_ENV === 'production' && env.AI_PROVIDER === 'mock'), {
  message: 'AI_PROVIDER=mock is for local demos only and is refused when NODE_ENV=production',
  path: ['AI_PROVIDER']
})

export type Env = z.infer<typeof Env>
export type AiConfig = z.infer<typeof Ai>

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = Env.safeParse({ ...source, AI_PROVIDER: source['AI_PROVIDER'] ?? 'none' })
  if (result.success) return result.data
  const lines = result.error.issues.map((issue) => `  ${issue.path.join('.') || '(root)'}: ${issue.message}`)
  throw new Error(`Invalid environment:\n${lines.join('\n')}`)
}
