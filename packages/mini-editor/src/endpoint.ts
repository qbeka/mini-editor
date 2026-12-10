// Finding the save server and turning failures into sentences a person can act on.
// Contract used by store.save(): resolveEndpoint() before the first POST, friendlyError() for every failure.

const SCAN = 20
const PING_MS = 1200

/** An error whose message is already fit for the toast. */
export class SaveError extends Error {
  constructor(message: string, public code: 'foreign' | 'unreachable' | 'server' | 'unreadable', public status?: number) {
    super(message)
    this.name = 'SaveError'
  }
}

type Probe = { state: 'ours' } | { state: 'other' } | { state: 'none' }

const cache = new Map<string, Promise<string>>()
// Session tokens by base URL, read from /ping. The server only hands one to a page on this machine.
const tokens = new Map<string, string>()

/** Forget a resolved endpoint, e.g. after a save could not reach it or its token went stale. */
export function forgetEndpoint(endpoint?: string) {
  if (!endpoint) return cache.clear(), tokens.clear()
  for (const k of [...cache.keys()]) if (k.startsWith(endpoint + '|')) cache.delete(k)
  tokens.delete(endpoint)
}

/** The token to send to `base`: from its /ping, else the one a devices-mode bundle carries. */
export function tokenFor(base: string): string | undefined {
  return tokens.get(base) ?? ((globalThis as any).__MINI_EDITOR_TOKEN__ || undefined)
}

export function portOf(endpoint: string): number | null {
  const m = /^https?:\/\/[^/:]+(?::(\d+))?/i.exec(endpoint)
  if (!m) return null
  return m[1] ? Number(m[1]) : endpoint.startsWith('https') ? 443 : 80
}

function withPort(endpoint: string, port: number) {
  return endpoint.replace(/^(https?:\/\/[^/:]+)(?::\d+)?/i, `$1:${port}`)
}

/** Read a body as JSON without throwing on HTML, empty or truncated replies. */
export async function readJson(res: Response): Promise<any> {
  try {
    const text = await res.text()
    return text ? JSON.parse(text) : null
  } catch {
    return null
  }
}

function timeout(ms: number): AbortSignal | undefined {
  const A = AbortSignal as any
  return typeof A?.timeout === 'function' ? A.timeout(ms) : undefined
}

async function probe(base: string, rootId?: string): Promise<Probe> {
  try {
    const res = await fetch(base + '/ping', { signal: timeout(PING_MS), cache: 'no-store' } as RequestInit)
    const j = res.ok ? await readJson(res) : null
    if (j && j.mini === true && (!rootId || !j.id || j.id === rootId)) {
      if (typeof j.token === 'string') tokens.set(base, j.token)
      return { state: 'ours' }
    }
    if (res.status === 403) {
      // Our server refusing this page (another origin, a LAN address): say so rather than "another app".
      const r = await readJson(res).catch(() => null)
      if (r && r.ok === false && typeof r.error === 'string' && r.code) throw new SaveError(r.error, 'server', 403)
    }
    return { state: 'other' }
  } catch (e) {
    if (e instanceof SaveError) throw e
    // A server without CORS headers fails the same way as no server. An opaque request tells them apart.
    if (typeof document === 'undefined' || !/^https?:/i.test(base)) return { state: 'none' }
    try {
      await fetch(base + '/ping', { mode: 'no-cors', signal: timeout(PING_MS), cache: 'no-store' } as RequestInit)
      return { state: 'other' }
    } catch {
      return { state: 'none' }
    }
  }
}

/**
 * Returns a base URL (ending in /__mini-editor) whose /ping answers { mini: true } for this project's root id.
 * Throws an Error with a friendly message otherwise. Afterwards tokenFor(base) has the session token.
 */
export function resolveEndpoint(endpoint: string, rootId?: string): Promise<string> {
  const key = `${endpoint}|${rootId ?? ''}`
  let p = cache.get(key)
  if (!p) {
    p = find(endpoint, rootId)
    cache.set(key, p)
    p.catch(() => cache.get(key) === p && cache.delete(key))
  }
  return p
}

async function find(endpoint: string, rootId?: string): Promise<string> {
  const first = await probe(endpoint, rootId)
  if (first.state === 'ours') return endpoint
  const port = portOf(endpoint)
  if (port === null) {
    // Same origin (Vite, serve): there is nothing to scan.
    throw new SaveError(first.state === 'other' ? 'This dev server has no save endpoint. Run npx @qbeka/mini-editor init.' : 'Save server not reachable. Is the dev server running?', first.state === 'other' ? 'foreign' : 'unreachable')
  }
  // The sidecar moves up one port at a time while ports are taken, so walk up until a port is free.
  for (let p = port + 1; p <= port + SCAN; p++) {
    const url = withPort(endpoint, p)
    const r = await probe(url, rootId)
    if (r.state === 'ours') return url
    if (r.state === 'none') break
  }
  if (first.state === 'other') throw new SaveError(`Port ${port} belongs to another app. Set MINI_EDITOR_PORT.`, 'foreign')
  throw new SaveError('Save server not reachable. Is the dev server running?', 'unreachable')
}

const NETWORK = /failed to fetch|fetch failed|load failed|networkerror|network request failed|econnrefused|aborted|timeout/i

/** A one-line message for the toast. Never raw JSON or a stack. */
export function friendlyError(err: unknown, endpoint: string): string {
  if (err instanceof SaveError) return err.message
  const e = err as any
  const msg = String(e?.message ?? e ?? '')
  if (e?.name === 'SaveError' && msg) return msg
  if (e?.name === 'AbortError' || e?.name === 'TimeoutError' || (e?.name === 'TypeError' && NETWORK.test(msg)) || NETWORK.test(msg)) {
    const port = portOf(endpoint)
    return port === null ? 'Save server not reachable. Is the dev server running?' : `Save server not reachable on port ${port}. Is the dev server running?`
  }
  return 'Save failed. See the dev server log.'
}

/** Turn a save reply into a message. 4xx replies from our server carry a sentence written for people. */
export function replyError(status: number, body: any): string {
  const said = body && typeof body.error === 'string' ? body.error.split('\n')[0].trim() : ''
  if (status >= 400 && status < 500 && said && body.ok === false && said.length <= 240) return said
  if (status === 404) return 'Save server not found. Is the dev server running?'
  if (!body) return 'The save server sent a reply mini-editor cannot read. Check MINI_EDITOR_PORT.'
  return 'Save failed. See the dev server log.'
}
