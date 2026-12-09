import type { App } from '../src/app'

export function client(app: App) {
  return async (method: string, path: string, body?: unknown) => {
    const init: RequestInit =
      body === undefined
        ? { method }
        : {
            method,
            headers: { 'content-type': 'application/json' },
            body: typeof body === 'string' ? body : JSON.stringify(body)
          }
    const response = await app.handle(new Request(`http://localhost${path}`, init))
    const text = await response.text()
    const json: unknown = text && response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text
    return { status: response.status, type: response.headers.get('content-type'), json }
  }
}

export const openAccess = { tokens: [], perMinute: 10_000 }
