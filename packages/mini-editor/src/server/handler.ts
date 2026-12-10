// The save server. One connect-style handler used by every adapter.
import fs from 'node:fs'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { findCall, rewrite, RewriteError } from './rewrite'
import { checkRequest, mayReadToken, maySave, newToken, rootId, tokenOk, TOKEN_HEADER, MESSAGES, type GuardOptions } from './guard'
import { checkSave } from './validate'
import { saveStyle } from './style'
import type { Kind } from '../kinds'

export const PREFIX = '/__mini-editor'
// Files a save may write: scripts and markup with <script> blocks.
export const EXT = /\.(m?[jt]sx?|cjs|cts|html?|vue|svelte|astro)$/
const MAX_BODY = 1 << 20
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.expo', '.turbo', 'coverage', '.vercel', '.output', 'ios', 'android', 'test-results', 'playwright-report'])

export interface HandlerOptions extends Partial<GuardOptions> {
  root: string
  /** Called after a file was written, with its new contents. */
  onWrite?: (file: string, code: string) => void
}

export interface SaveBody {
  id: string
  kind: Kind
  value: any
  saved?: any
  loc?: string
  /** Compute the rewrite and diff without touching the file. */
  dry?: boolean
  /** With dry: rewrite this text instead of the file (demos, previews). */
  source?: string
}

export function listFiles(root: string, out: string[] = [], depth = 0): string[] {
  if (depth > 12) return out
  let ents: fs.Dirent[]
  try {
    ents = fs.readdirSync(root, { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of ents) {
    if (e.name.startsWith('.') && e.name !== '.') continue
    const p = path.join(root, e.name)
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) listFiles(p, out, depth + 1)
    } else if (e.isFile() && EXT.test(e.name)) out.push(p) // symlinks are skipped: they could point outside the root
  }
  return out
}

/** Find the single file that holds tune(id). The hint (from the dev transform) is tried first. */
export function locate(root: string, id: string, hint?: string): string {
  const hinted = hint ? path.resolve(root, hint.replace(/:\d+$/, '')) : undefined
  if (hinted && hinted.startsWith(path.resolve(root) + path.sep) && !hinted.includes(`${path.sep}node_modules${path.sep}`) && fs.existsSync(hinted)) {
    const code = fs.readFileSync(hinted, 'utf8')
    if (code.includes(id) && findCall(code, hinted, id)) return hinted
  }
  const hits: string[] = []
  for (const f of listFiles(root)) {
    const code = fs.readFileSync(f, 'utf8')
    if (!code.includes(id)) continue
    try {
      if (findCall(code, f, id)) hits.push(f)
    } catch (e) {
      if (e instanceof RewriteError) throw e
    }
  }
  if (!hits.length) throw new RewriteError(`Could not find tune("${id}") in this project.`, 404)
  if (hits.length > 1) throw new RewriteError(`"${id}" is used in ${hits.length} files: ${hits.map((h) => path.relative(root, h)).join(', ')}. Give each call its own id.`, 409)
  return hits[0]
}


const OUTSIDE = 'That file is outside the project root. Set the root option to include it.'

/** A call-site hint must be a plain relative path inside the root: no "..", not absolute. */
function checkLoc(loc: unknown) {
  if (loc === undefined || loc === null) return
  if (typeof loc !== 'string' || loc.length > 1000 || loc.includes('\0')) throw new RewriteError(OUTSIDE, 400)
  const file = loc.replace(/:\d+$/, '')
  if (path.isAbsolute(file) || /^[a-z]:/i.test(file) || file.split(/[\\/]/).includes('..')) throw new RewriteError(OUTSIDE, 400)
}

/** The real file must sit inside the real root (no symlink escape), outside node_modules, with a source extension. */
export function assertWritable(root: string, file: string) {
  let real: string, realRoot: string
  try {
    real = fs.realpathSync(file)
    realRoot = fs.realpathSync(root)
  } catch {
    throw new RewriteError(OUTSIDE, 403)
  }
  const rel = path.relative(realRoot, real)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || rel.split(path.sep).includes('node_modules') || !EXT.test(real) || !fs.statSync(real).isFile()) throw new RewriteError(OUTSIDE, 403)
}

export function save(root: string, body: SaveBody, onWrite?: HandlerOptions['onWrite']) {
  if (!body || typeof body.id !== 'string' || !body.id || body.id.length > 200) throw new RewriteError('The save request has no id.', 400)
  checkLoc(body.loc)
  const file = locate(root, body.id, body.loc ?? undefined)
  assertWritable(root, file)
  const code = body.dry && typeof body.source === 'string' ? body.source : fs.readFileSync(file, 'utf8')
  const saved = checkSave(code, file, body)
  const r = rewrite(code, file, { ...body, saved })
  if (r.changed && !body.dry) {
    onWrite?.(file, r.code)
    fs.writeFileSync(file, r.code)
  }
  return { ok: true, file: path.relative(root, file), changed: r.changed, diff: [{ line: r.line, before: r.before, after: r.after }], code: body.dry ? r.code : undefined }
}

class TooLarge extends Error {}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let s = ''
    let over = false
    req.on('data', (c) => {
      if (over) return
      s += c
      if (s.length > MAX_BODY) (over = true), (s = '')
    })
    req.on('end', () => (over ? reject(new TooLarge()) : resolve(s)))
    req.on('error', reject)
  })
}

function send(res: ServerResponse, status: number, body: unknown, origin?: string) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json')
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('vary', 'Origin')
  // Never a wildcard: only an origin the guard allowed is echoed.
  if (origin) res.setHeader('access-control-allow-origin', origin)
  res.end(JSON.stringify(body))
}

export function createHandler(o: HandlerOptions) {
  const root = path.resolve(o.root)
  const id = rootId(root)
  // Clients read the token from /ping (same machine) or get it baked into their bundle (devices mode).
  const guard: GuardOptions = { token: o.token || newToken(), origins: o.origins ?? 'same', appPorts: o.appPorts, devices: o.devices, remote: o.remote }
  return async function miniEditorHandler(req: IncomingMessage, res: ServerResponse, next?: () => void) {
    const url = (req.url ?? '').split('?')[0]
    if (!url.startsWith(PREFIX)) return next ? next() : send(res, 404, { ok: false, error: 'not found' })
    const route = url.slice(PREFIX.length)
    const known = route === '/ping' || route === '/save' || route === '/style'
    if (!known) return next ? next() : send(res, 404, { ok: false, error: 'not found' })
    const v = checkRequest(req, guard)
    if (!v.ok) return send(res, v.status, { ok: false, error: v.error, code: v.code })
    if (req.method === 'OPTIONS') {
      res.statusCode = 204
      res.setHeader('vary', 'Origin')
      if (v.origin) {
        res.setHeader('access-control-allow-origin', v.origin)
        res.setHeader('access-control-allow-methods', 'GET, POST')
        res.setHeader('access-control-allow-headers', `content-type, ${TOKEN_HEADER}`)
        res.setHeader('access-control-max-age', '600')
      }
      return res.end()
    }
    try {
      if (route === '/ping') return send(res, 200, { ok: true, mini: true, id, ...(mayReadToken(req, v, guard) ? { token: guard.token } : {}) }, v.origin)
      // /style writes let HMR run: the page has to pick up the rule or JSX it now holds
      if ((route === '/save' || route === '/style') && req.method === 'POST') {
        // A tunnel agent or proxy on this machine forwards remote visitors from loopback: the Host tells them apart.
        if (!maySave(req, guard)) return send(res, 403, { ok: false, error: MESSAGES.host, code: 'host' }, v.origin)
        if (!tokenOk(req.headers[TOKEN_HEADER], guard.token)) return send(res, 403, { ok: false, error: MESSAGES.token, code: 'token' }, v.origin)
        let body: any
        try {
          body = JSON.parse(await readBody(req))
        } catch (e) {
          if (e instanceof TooLarge) return send(res, 413, { ok: false, error: 'The save request is too large.' }, v.origin)
          return send(res, 400, { ok: false, error: 'The save request could not be read.' }, v.origin)
        }
        return send(res, 200, route === '/style' ? saveStyle(root, body) : save(root, body, o.onWrite), v.origin)
      }
    } catch (e: any) {
      const status = e instanceof RewriteError ? e.status : 500
      if (status >= 500) console.error('[mini-editor] save failed:', e)
      return send(res, status, { ok: false, error: status >= 500 ? 'Save failed. See the dev server log.' : e?.message ?? String(e) }, v.origin)
    }
    return next ? next() : send(res, 404, { ok: false, error: 'not found' }, v.origin)
  }
}
