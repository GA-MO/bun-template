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

const minTokenLength = 16

const Base = z.object({
  NODE_ENV: Mode,
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  DATABASE_PREPARE: z.stringbool().default(true),
  API_TOKENS: z
    .string()
    .default('')
    .transform((raw, context) => {
      const tokens: string[] = []
      for (const [index, entry] of raw.split(',').entries()) {
        const token = entry.trim()
        if (token === '') continue
        const problem = !/^[\x21-\x7E]+$/.test(token)
          ? `Entry ${index + 1} must be printable ASCII with no spaces`
          : token.length < minTokenLength
            ? `Entry ${index + 1} is shorter than ${minTokenLength} characters, generate one with openssl rand -hex 32`
            : undefined
        if (problem) {
          context.addIssue({ code: 'custom', message: problem })
          return z.NEVER
        }
        if (!tokens.includes(token)) tokens.push(token)
      }
      return tokens
    }),
  CHAT_RATE_LIMIT: z.coerce
    .number('Must be a whole number of requests per minute from 1 to 10000')
    .int()
    .min(1)
    .max(10_000)
    .default(10)
})

const Env = z
  .intersection(Base, Ai)
  .refine((env) => !(env.NODE_ENV === 'production' && env.AI_PROVIDER === 'mock'), {
    message: 'AI_PROVIDER=mock is for local demos only and is refused when NODE_ENV=production',
    path: ['AI_PROVIDER']
  })
  .refine((env) => !(env.NODE_ENV === 'production' && env.API_TOKENS.length === 0), {
    message: 'Required in production: a comma-separated list of tokens, for example from openssl rand -hex 32',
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
