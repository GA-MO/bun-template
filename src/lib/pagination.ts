import { z } from 'zod'

export const PageQuery = z.object({
  page: z.coerce
    .number({ error: 'page must be a whole number' })
    .int('page must be a whole number')
    .min(1, 'page starts at 1')
    .max(1_000_000, 'page must be 1,000,000 or lower')
    .default(1),
  pageSize: z.coerce
    .number({ error: 'pageSize must be a whole number' })
    .int('pageSize must be a whole number')
    .min(1, 'pageSize must be at least 1')
    .max(100, 'pageSize must be 100 or lower')
    .default(20)
})

export type PageQuery = z.infer<typeof PageQuery>

export function Page<Item extends z.ZodType>(item: Item) {
  return z.object({
    items: z.array(item),
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
    totalPages: z.number().int()
  })
}

export function toPage<Item>(items: Item[], total: number, { page, pageSize }: PageQuery) {
  return { items, page, pageSize, total, totalPages: Math.ceil(total / pageSize) }
}

export function offsetOf({ page, pageSize }: PageQuery) {
  return (page - 1) * pageSize
}
