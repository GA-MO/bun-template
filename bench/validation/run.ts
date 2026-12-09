import autocannon from 'autocannon'
import { createBenchApp } from './server'

const port = Number(process.env['PORT'] ?? 3100)
const rounds = Number(process.env['ROUNDS'] ?? 6)
const duration = Number(process.env['DURATION'] ?? 10)
const variants = ['typebox', 'zod'] as const
const payload = JSON.stringify({ title: 'Buy milk and eggs for the week', body: 'Two bottles of milk, a dozen eggs.' })

async function micro(variant: (typeof variants)[number]) {
  const app = createBenchApp(variant)
  const request = () =>
    new Request('http://localhost/notes', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: payload
    })
  for (let i = 0; i < 20_000; i++) await app.handle(request())
  const iterations = 200_000
  const started = Bun.nanoseconds()
  for (let i = 0; i < iterations; i++) await app.handle(request())
  return (Bun.nanoseconds() - started) / iterations / 1000
}

async function load(variant: (typeof variants)[number]) {
  const server = Bun.spawn(['bun', new URL('./server.ts', import.meta.url).pathname, variant], {
    env: { ...process.env, PORT: String(port) },
    stdout: 'pipe'
  })
  const reader = server.stdout.getReader()
  await reader.read()
  const sample = await fetch(`http://localhost:${port}/notes`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: payload
  })
  if (sample.status !== 200) throw new Error(`${variant} answered ${sample.status}`)
  const invalid = await fetch(`http://localhost:${port}/notes`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: '' })
  })
  if (invalid.status !== 422) throw new Error(`${variant} did not validate: ${invalid.status}`)
  await autocannon({ url: `http://localhost:${port}/ping`, connections: 64, duration: 2 })
  const cpu = Bun.sleep((duration / 2) * 1000).then(() =>
    Bun.spawnSync(['ps', '-o', '%cpu=', '-p', `${server.pid},${process.pid}`])
      .stdout.toString()
      .trim()
      .split(/\s+/)
  )
  const result = await autocannon({
    url: `http://localhost:${port}/notes`,
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: payload,
    connections: 64,
    pipelining: 1,
    duration
  })
  server.kill()
  await server.exited
  const [serverCpu, clientCpu] = await cpu
  return {
    rps: result.requests.average,
    p99: result.latency.p99,
    errors: result.errors + result.non2xx,
    cpu: `server ${serverCpu}% / load generator ${clientCpu}%`
  }
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? Number.NaN

const results: Record<string, { rps: number[]; p99: number[]; micro: number[] }> = {
  typebox: { rps: [], p99: [], micro: [] },
  zod: { rps: [], p99: [], micro: [] }
}

for (let round = 1; round <= rounds; round++) {
  for (const variant of round % 2 ? variants : [...variants].reverse()) {
    const { rps, p99, errors, cpu } = await load(variant)
    if (errors > 0) throw new Error(`${variant} had ${errors} failed requests`)
    results[variant]?.rps.push(rps)
    results[variant]?.p99.push(p99)
    results[variant]?.micro.push(await micro(variant))
    console.log(`round ${round} ${variant}: ${Math.round(rps)} req/s, p99 ${p99} ms, cpu ${cpu}`)
  }
}

console.log(
  `\nBun ${Bun.version}, ${navigator.hardwareConcurrency} cores, ${rounds} rounds x ${duration}s, 64 connections`
)
const range = (values: number[]) => `${Math.round(Math.min(...values))}-${Math.round(Math.max(...values))}`
console.log('| schema | req/s median (range) | p99 ms median | app.handle µs/req median (range) |')
console.log('|---|---|---|---|')
for (const variant of variants) {
  const run = results[variant]
  if (!run) continue
  console.log(
    `| ${variant === 'typebox' ? 'Elysia t (TypeBox)' : 'zod 4'} | ${Math.round(median(run.rps))} (${range(run.rps)}) | ${median(run.p99)} | ${median(run.micro).toFixed(2)} (${Math.min(...run.micro).toFixed(2)}-${Math.max(...run.micro).toFixed(2)}) |`
  )
}
