// A small standalone server for stacks whose dev server we cannot extend (Next, Metro):
// the save endpoint with CORS, a WebSocket relay to devices, and the remote panel page.
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocketServer, type WebSocket } from 'ws'
import { createHandler, PREFIX } from './handler'
import { tcpOpen } from './ports'
import { bindHost, checkRequest, isLoopbackName, MESSAGES, newToken, rootId, tokenOk, type GuardOptions } from './guard'

export interface SidecarOptions {
  root: string
  port?: number
  quiet?: boolean
  /** Fail instead of moving to the next port (the app was told this port). */
  strictPort?: boolean
  /** Bind address. Defaults to MINI_EDITOR_HOST, else 127.0.0.1. A non-loopback address turns on devices mode. */
  host?: string
  /** The session token. One is generated when left out. */
  token?: string
  /**
   * The app's dev server port (Next 3000, Metro 8081). Only pages on localhost, 127.0.0.1 or [::1] at this port,
   * and the panel the sidecar serves itself, may read the token and save. Any localhost port when left out.
   */
  appPort?: number | number[]
}

export interface Sidecar {
  port: number
  url: string
  close: () => void
  token: string
  /** Listening beyond loopback for phones on the LAN. */
  devices: boolean
}

/** Is a mini-editor sidecar for this root already answering on this port? (another process of the same dev server) */
async function ping(host: string, port: number, root: string): Promise<{ state: 'ours' | 'other' | 'none'; token?: string }> {
  try {
    const r = await fetch(`http://${host}:${port}/__mini-editor/ping`, { signal: AbortSignal.timeout(800) })
    const j: any = await r.json().catch(() => null)
    return j?.mini && j.id === rootId(root) ? { state: 'ours', token: typeof j.token === 'string' ? j.token : undefined } : { state: 'other' }
  } catch {
    return { state: 'none' } // nothing answered over HTTP
  }
}

/** Who holds this port on loopback: nobody, our own sidecar for this root, or another app. */
export async function portState(port: number, root: string): Promise<{ state: 'free' | 'ours' | 'other'; v6?: boolean; token?: string }> {
  const [v4, v6] = await Promise.all([tcpOpen('127.0.0.1', port), tcpOpen('::1', port)])
  if (!v4 && !v6) return { state: 'free' }
  const p = await ping(v4 ? '127.0.0.1' : '[::1]', port, root)
  if (p.state === 'ours') return { state: 'ours', token: p.token }
  return { state: 'other', v6: v6 && !v4 }
}

const here = typeof __dirname !== 'undefined' ? __dirname : path.dirname(fileURLToPath(import.meta.url))

/** A port from argv (--port 3001, --port=3001, -p 3001), or undefined. */
export function argvPort(argv = process.argv): number | undefined {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const m = /^--port=(\d+)$/.exec(a)
    const v = m ? m[1] : a === '--port' || a === '-p' ? argv[i + 1] : undefined
    const n = Number(v)
    if (v !== undefined && Number.isInteger(n) && n > 0 && n < 65536) return n
  }
}

/** The first of these that is a valid port. */
export function firstPort(...xs: unknown[]): number | undefined {
  for (const x of xs) {
    const n = Number(x)
    if (x !== undefined && x !== null && x !== '' && Number.isInteger(n) && n > 0 && n < 65536) return n
  }
}

export function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) return a.address
  return 'localhost'
}

const PANEL_HTML = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>mini-editor</title><link rel="icon" href="data:,">
<style>html,body{margin:0;height:100%;background:#f6f5f1;font:13px Inter,system-ui,sans-serif;color:#74726c}body{display:grid;place-items:center}</style></head>
<body><div id="empty">Waiting for an app</div><script type="module" src="${PREFIX}/panel.js"></script></body></html>`

export function startSidecar(o: SidecarOptions): Promise<Sidecar> {
  const g = globalThis as any
  const key = '__MINI_EDITOR_SIDECAR__' + path.resolve(o.root)
  if (g[key]) return g[key]
  const host = o.host ?? bindHost()
  const devices = !isLoopbackName(host)
  const appPorts = o.appPort === undefined ? undefined : ([] as number[]).concat(o.appPort).filter((p) => Number.isInteger(p) && p > 0)
  const guard: GuardOptions = { token: o.token || newToken(), origins: 'loopback', appPorts: appPorts?.length ? appPorts : undefined, devices }
  const told = new Set<string>()
  const handler = createHandler({ root: o.root, ...guard })
  // A page on another localhost port was refused: say once which port the sidecar expects, in case it guessed wrong.
  const explain = (origin: string | undefined) => {
    let u: URL
    try {
      u = new URL(origin ?? '')
    } catch {
      return
    }
    if (!isLoopbackName(u.hostname) || told.has(u.origin)) return
    told.add(u.origin)
    console.warn(`[mini-editor] refused a save from ${u.origin}: the sidecar only answers the app on port ${guard.appPorts!.join(', ')}. If the app runs elsewhere, pass its port as appPort.`)
  }
  const server = http.createServer((req, res) => {
    const v = checkRequest(req, guard)
    if (!v.ok) {
      if (v.code === 'origin' && guard.appPorts && !o.quiet) explain(req.headers.origin)
      res.statusCode = v.status
      res.setHeader('content-type', 'application/json')
      return res.end(JSON.stringify({ ok: false, error: v.error, code: v.code }))
    }
    const url = (req.url ?? '/').split('?')[0]
    if (url === '/' || url === PREFIX || url === PREFIX + '/') {
      res.setHeader('content-type', 'text/html')
      return res.end(PANEL_HTML)
    }
    if (url === PREFIX + '/panel.js' || /^\/__mini-editor\/chunk-[\w-]+\.js$/.test(url)) {
      const file = path.join(here, url.slice(PREFIX.length + 1))
      if (fs.existsSync(file)) {
        res.setHeader('content-type', 'text/javascript')
        return res.end(fs.readFileSync(file))
      }
    }
    void handler(req, res)
  })
  const wss = new WebSocketServer({
    server,
    path: PREFIX + '/ws',
    maxPayload: 1 << 20,
    // Browsers cannot set headers on a WebSocket, so the token rides in the query.
    verifyClient: (info, cb) => {
      const v = checkRequest(info.req, guard)
      if (!v.ok) {
        if (v.code === 'origin' && guard.appPorts && !o.quiet) explain(info.req.headers.origin)
        return cb(false, v.status, v.error)
      }
      const token = new URL(info.req.url ?? '', 'http://x').searchParams.get('token')
      if (!tokenOk(token, guard.token)) return cb(false, 403, MESSAGES.token)
      cb(true)
    },
  })
  // Listen errors (a taken port) are handled below; ws re-emits them here.
  wss.on('error', () => {})
  const apps = new Set<WebSocket>(), panels = new Set<WebSocket>()
  wss.on('connection', (ws, req) => {
    const role = new URL(req.url ?? '', 'http://x').searchParams.get('role')
    const mine = role === 'panel' ? panels : apps
    const others = role === 'panel' ? apps : panels
    mine.add(ws)
    if (role === 'panel') apps.forEach((a) => a.send(JSON.stringify({ t: 'sync' })))
    ws.on('message', (data) => others.forEach((x) => x.readyState === 1 && x.send(String(data))))
    ws.on('close', () => mine.delete(ws))
  })
  const asked = o.port ?? 5199
  const p = new Promise<Sidecar>((resolve, reject) => {
    let port = asked
    const taken = () => Object.assign(new Error(`Port ${port} is taken.`), { code: 'EADDRINUSE' })
    const next = () => {
      if (o.strictPort || port >= asked + 20) return false
      port++
      void tryListen()
      return true
    }
    const tryListen = async () => {
      // Check before binding: a 127.0.0.1 bind can succeed next to another app on 0.0.0.0 and steal its localhost traffic.
      const st = await portState(port, o.root)
      if (st.state === 'ours') {
        // Next and Metro load their config in more than one process: share the first sidecar.
        return resolve({ port, url: `http://localhost:${port}`, token: st.token ?? guard.token, devices, close: () => void delete g[key] })
      }
      if (st.state === 'other') {
        if (st.v6 && o.strictPort) {
          console.warn(`[mini-editor] [::1]:${port} is answered by another server, so localhost:${port} may not reach the panel. Pick another port.`)
        } else if (!next()) return reject(taken())
        else return
      }
      server.once('error', (e: any) => {
        if (e.code === 'EADDRINUSE' && next()) return
        reject(e)
      })
      server.listen(port, host, () => {
        const url = `http://localhost:${port}`
        server.removeAllListeners('error')
        server.on('error', (e) => console.warn('[mini-editor] sidecar:', e?.message ?? e))
        if (port !== asked && !o.quiet) console.log(`[mini-editor] port ${asked} is taken, using ${port}`)
        if (!o.quiet) console.log(devices ? `[mini-editor] panel ${url}  (devices: http://${lanAddress()}:${port}, token required)` : `[mini-editor] panel ${url}`)
        resolve({ port, url, token: guard.token, devices, close: () => (wss.close(), server.close(), delete g[key]) })
      })
    }
    void tryListen()
  })
  g[key] = p
  return p
}
