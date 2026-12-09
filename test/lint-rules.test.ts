import { afterAll, describe, expect, test } from 'bun:test'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const root = join(import.meta.dir, '..')
const sandbox = await mkdtemp(join(tmpdir(), 'lint-rules-'))
await cp(join(root, 'biome.json'), join(sandbox, 'biome.json'))
await cp(join(root, 'lint'), join(sandbox, 'lint'), { recursive: true })

afterAll(() => rm(sandbox, { recursive: true, force: true }))

async function lint(path: string, source: string) {
  const file = join(sandbox, path)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, source)
  const run = Bun.spawnSync([join(root, 'node_modules/.bin/biome'), 'lint', '--vcs-enabled=false', path], {
    cwd: sandbox
  })
  return { failed: run.exitCode !== 0, output: run.stdout.toString() + run.stderr.toString() }
}

describe('layer rule', () => {
  test('service.ts importing elysia fails with a fix-it message', async () => {
    const { failed, output } = await lint(
      'src/modules/probe/service.ts',
      "import { Elysia } from 'elysia'\nexport const probe = new Elysia()\n"
    )
    expect(failed).toBe(true)
    expect(output).toContain('noRestrictedImports')
    expect(output).toContain("Move routing, status codes and Context into the module's index.ts")
  })

  test('service.ts importing an elysia subpath fails', async () => {
    const { failed } = await lint(
      'src/modules/probe/service.ts',
      "import { t } from 'elysia/type-system'\nexport const probe = t\n"
    )
    expect(failed).toBe(true)
  })

  test('model.ts importing @elysia/openapi fails', async () => {
    const { failed } = await lint(
      'src/modules/probe/model.ts',
      "import { openapi } from '@elysia/openapi'\nexport const probe = openapi\n"
    )
    expect(failed).toBe(true)
  })

  test('service.ts importing the http layer fails', async () => {
    const { failed, output } = await lint(
      'src/modules/probe/service.ts',
      "import { Problem } from '../../http/problem'\nexport const probe = Problem\n"
    )
    expect(failed).toBe(true)
    expect(output).toContain('must not depend on the HTTP layer')
  })

  test('index.ts may import elysia', async () => {
    const { failed, output } = await lint(
      'src/modules/probe/index.ts',
      "import { Elysia } from 'elysia'\nexport const probe = new Elysia()\n"
    )
    expect(output).not.toContain('noRestrictedImports')
    expect(failed).toBe(false)
  })
})

describe('type assertion rule', () => {
  test.each([
    ['as', 'export const n = JSON.parse("1") as number\n'],
    ['double as', 'export const n = JSON.parse("1") as unknown as string\n'],
    ['angle bracket', 'export const n = <number>JSON.parse("1")\n']
  ])('%s fails', async (_, source) => {
    const { failed, output } = await lint('src/probe.ts', source)
    expect(failed).toBe(true)
    expect(output).toContain('type guard')
  })

  test('as const passes', async () => {
    const { failed } = await lint('src/probe.ts', 'export const levels = ["a", "b"] as const\n')
    expect(failed).toBe(false)
  })
})
