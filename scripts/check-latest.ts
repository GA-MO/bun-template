import { readFile } from 'node:fs/promises'

const day = 24 * 60 * 60 * 1000
const root = new URL('..', import.meta.url)
const readmePath = new URL('README.md', root)
const begin = '<!-- versions:begin -->'
const end = '<!-- versions:end -->'

type Registry = { 'dist-tags': Record<string, string>; time: Record<string, string> }
type Row = { name: string; installed: string; latest: string; latestDate: string; allowed: string; status: string }

function isRegistry(value: unknown): value is Registry {
  return typeof value === 'object' && value !== null && 'dist-tags' in value && 'time' in value
}

async function minimumAgeDays() {
  const config = await readFile(new URL('bunfig.toml', root), 'utf8')
  const seconds = Number(/minimumReleaseAge\s*=\s*(\d+)/.exec(config)?.[1] ?? 0)
  return seconds / 86_400
}

async function registry(name: string): Promise<Registry> {
  const response = await fetch(`https://registry.npmjs.org/${name.replace('/', '%2F')}`)
  if (!response.ok) throw new Error(`npm registry answered ${response.status} for ${name}`)
  const body: unknown = await response.json()
  if (!isRegistry(body)) throw new Error(`npm registry sent an unexpected document for ${name}`)
  return body
}

async function installedVersion(name: string) {
  const manifest: unknown = await Bun.file(new URL(`node_modules/${name}/package.json`, root)).json()
  return typeof manifest === 'object' && manifest !== null && 'version' in manifest ? String(manifest.version) : '-'
}

function stable(version: string) {
  return /^\d+\.\d+\.\d+$/.test(version)
}

function compare(a: string, b: string) {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number))
  for (let i = 0; i < 3; i++) {
    const diff = (x?.[i] ?? 0) - (y?.[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

function newestAllowed(info: Registry, cutoff: number, latest: string) {
  return Object.entries(info.time)
    .filter(([version, date]) => stable(version) && compare(version, latest) <= 0 && Date.parse(date) <= cutoff)
    .map(([version]) => version)
    .sort(compare)
    .at(-1)
}

async function row(name: string, installed: string, ageDays: number, now: number): Promise<Row> {
  const info = await registry(name)
  const latest = info['dist-tags']['latest'] ?? '-'
  const latestDate = info.time[latest]?.slice(0, 10) ?? '-'
  const allowed = newestAllowed(info, now - ageDays * day, latest) ?? '-'
  const status =
    installed === latest
      ? 'up to date'
      : installed === allowed
        ? `newest allowed; ${latest} is under ${ageDays} days old`
        : `behind: bump to ${allowed}`
  return { name, installed, latest, latestDate, allowed, status }
}

function table(rows: Row[], checked: string) {
  const lines = [
    `Checked ${checked} against registry.npmjs.org.`,
    '',
    '| Package | Installed | Latest (published) | Newest allowed by age gate | Status |',
    '|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.name} | ${r.installed} | ${r.latest} (${r.latestDate}) | ${r.allowed} | ${r.status} |`)
  ]
  return lines.join('\n')
}

const now = Date.now()
const ageDays = await minimumAgeDays()
const manifest = await Bun.file(new URL('package.json', root)).json()
const dependencies: Record<string, string> = { ...manifest.dependencies, ...manifest.devDependencies }
const rows = await Promise.all([
  row('bun', Bun.version, ageDays, now),
  ...Object.keys(dependencies)
    .sort()
    .map(async (name) => row(name, await installedVersion(name), ageDays, now))
])
const output = table(rows, new Date(now).toLocaleDateString('sv-SE'))
console.log(output)

if (process.argv.includes('--write')) {
  const readme = await readFile(readmePath, 'utf8')
  const start = readme.indexOf(begin)
  const stop = readme.indexOf(end)
  if (start === -1 || stop === -1) throw new Error(`README.md needs ${begin} and ${end} markers`)
  await Bun.write(readmePath, `${readme.slice(0, start + begin.length)}\n${output}\n${readme.slice(stop)}`)
  console.log('\nUpdated the table in README.md')
}

const behind = rows.filter((r) => r.status.startsWith('behind'))
if (behind.length > 0)
  console.log(`\n${behind.length} package(s) can be bumped: ${behind.map((r) => r.name).join(', ')}`)
