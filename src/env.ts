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
  DATABASE_PREPARE: z.stringbool().default(true),
  API_TOKENS: z
    .string()
    .default('')
    .transform((value) => [...new Set(value.split(',').map((token) => token.trim()))].filter(Boolean))
    .pipe(
      z.array(
        z
          .string()
          .min(16, 'Each token needs at least 16 characters. Generate one with: openssl rand -hex 32')
          .regex(/^[\x21-\x7E]+$/, 'Tokens may contain only printable ASCII without spaces')
      )
    ),
  CHAT_RATE_LIMIT: z.coerce
    .number('CHAT_RATE_LIMIT must be a whole number of requests per minute')
    .int('CHAT_RATE_LIMIT must be a whole number of requests per minute')
    .min(1)
    .max(10_000)
    .default(20)
})

const Env = z
  .intersection(Base, Ai)
  .refine((env) => !(env.NODE_ENV === 'production' && env.AI_PROVIDER === 'mock'), {
    message: 'AI_PROVIDER=mock is for local demos only and is refused when NODE_ENV=production',
    path: ['AI_PROVIDER']
  })
  .refine((env) => !(env.NODE_ENV === 'production' && env.API_TOKENS.length === 0), {
    message: 'Set API_TOKENS to one or more comma-separated tokens. Production refuses to start without them.',
    path: ['API_TOKENS']
  })

export type Env = z.infer<typeof Env>
export type AiConfig = z.infer<typeof Ai>

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = Env.safeParse({ ...source, AI_PROVIDER: source['AI_PROVIDER'] ?? 'none' })
  if (result.success) return result.data
  const lines = result.error.issues.map((issue) => `  ${issue.path.join('.') || '(root)'}: ${issue.message}`)
  throw new Error(`Invalid environment:\n${lines.join('\n')}`)
}
