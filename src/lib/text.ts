import { z } from 'zod'

export const nulMessage = (label: string) => `${label} cannot contain the NUL character (\\u0000)`

export function text(label: string) {
  return z
    .string({ error: (issue) => (issue.code === 'invalid_type' ? `${label} must be text` : undefined) })
    .refine((value) => !value.includes('\u0000'), nulMessage(label))
}
