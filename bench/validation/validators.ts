import { t } from 'elysia'
import { TypeCompiler } from 'elysia/type-system'
import { z } from 'zod'

const values = Array.from({ length: 1024 }, (_, i) => ({
  title: `Buy milk and eggs for week ${i}`,
  body: i % 7 === 0 ? 'x'.repeat(10_001) : `Two bottles of milk, ${i} eggs.`
}))
const expectedValid = values.filter((value) => value.body.length <= 10_000).length
const typebox = TypeCompiler.Compile(
  t.Object(
    { title: t.String({ minLength: 1, maxLength: 200 }), body: t.String({ maxLength: 10_000, default: '' }) },
    { additionalProperties: false }
  )
)
const zod = z.strictObject({ title: z.string().min(1).max(200), body: z.string().max(10_000).default('') })

function measure(name: string, validate: (value: unknown) => boolean) {
  const valid = values.filter(validate).length
  if (valid !== expectedValid) throw new Error(`${name} accepted ${valid} payloads, expected ${expectedValid}`)
  const runs: number[] = []
  for (let run = 0; run < 8; run++) {
    const iterations = 1_048_576
    let accepted = 0
    const started = Bun.nanoseconds()
    for (let i = 0; i < iterations; i++) if (validate(values[i & 1023])) accepted++
    const elapsed = Bun.nanoseconds() - started
    if (accepted !== expectedValid * 1024) throw new Error(`${name} counted ${accepted} accepted payloads`)
    if (run > 0) runs.push(elapsed / iterations)
  }
  runs.sort((a, b) => a - b)
  console.log(`| ${name} | ${runs[3]?.toFixed(1)} | ${runs[0]?.toFixed(1)}-${runs[6]?.toFixed(1)} |`)
}

console.log('| validator | ns/op median of 7 runs | range |')
console.log('|---|---|---|')
measure('TypeBox compiled Check', (value) => typebox.Check(value))
measure('zod 4 safeParse', (value) => zod.safeParse(value).success)
