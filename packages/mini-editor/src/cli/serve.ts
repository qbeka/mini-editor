// `mini-editor serve`: a static server for plain HTML with the editor wired in through the import map.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHandler, PREFIX } from '../server/handler'
import { bindHost, checkRequest, isLoopbackName, newToken, REMOTE_WARNING, type GuardOptions } from '../server/guard'
import { tcpOpen } from '../server/ports'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.mp4': 'video/mp4', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon', '.glb': 'model/gltf-binary',
}

const dist = path.dirname(fileURLToPath(import.meta.url))
const DEV = `${PREFIX}/dev.js`

/** Point "@qbeka/mini-editor" at the dev runtime, adding an import map when the page has none. */
export function injectRuntime(html: string): string {
  let found = false
  const out = html.replace(/<script\s+type=["']importmap["']\s*>([\s\S]*?)<\/script>/i, (m, json) => {
    try {
      const map = JSON.parse(json)
      map.imports = { ...map.imports, '@qbeka/mini-editor': DEV }
      found = true
      return `<script type="importmap">${JSON.stringify(map)}</script>`
    } catch {
      return m
    }
  })
  // The editor comes up on every page, so Pick works before the first tune() call.
  const boot = `<script type="module">import { start } from '@qbeka/mini-editor'; start()</script>`
  if (found) return out.replace(/(<script\s+type=["']importmap["']\s*>[\s\S]*?<\/script>)/i, `$1\n${boot}`)
  const tag = `<script type="importmap">${JSON.stringify({ imports: { '@qbeka/mini-editor': DEV } })}</script>\n${boot}`
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => `${m}\n${tag}`)
  return tag + '\n' + html
}

const hidden = (p: string) => p.split(/[\\/]/).some((seg) => seg.startsWith('.'))

/**
 * The file a URL path names inside root, or null: no dotfiles or dot-directories in any segment, and the real
 * path (symlinks resolved) must stay inside the real root. A directory gives its index.html.
 */
export function resolveStatic(root: string, url: string): string | null {
  if (url.includes('\0') || hidden(url)) return null
  let file = path.join(root, url)
  if (file !== root && !file.startsWith(root + path.sep)) return null
  let real: string, realRoot: string
  try {
    realRoot = fs.realpathSync(root)
    real = fs.realpathSync(file)
    if (fs.statSync(real).isDirectory()) {
      file = path.join(file, 'index.html')
      real = fs.realpathSync(file)
    }
  } catch {
    return null
  }
  const rel = path.relative(realRoot, real)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || hidden(rel) || !fs.statSync(real).isFile()) return null
  return real
}

export interface ServeOptions {
  strictPort?: boolean
  host?: string
  /**
   * Let pages opened through a tunnel or another host name load and save. true: any Host. A list: these names,
   * a leading dot matches subdomains (".trycloudflare.com"). Everyone who can reach them can rewrite your source.
   */
  allowRemote?: boolean | string[]
  quiet?: boolean
}

/**
 * Serve `dir` on 127.0.0.1 (MINI_EDITOR_HOST to change it). Unless strict, a taken port moves to the next free one
 * (up to 20 later); read the real port from server.address().
 */
export function serve(dir: string, port = 5182, o: ServeOptions = {}): Promise<http.Server> {
  const root = path.resolve(dir)
  const host = o.host ?? bindHost()
  const remote = o.allowRemote === true ? true : Array.isArray(o.allowRemote) && o.allowRemote.length ? o.allowRemote : undefined
  if (remote && !o.quiet) console.warn(REMOTE_WARNING('--allow-remote'))
  const guard: GuardOptions = { token: newToken(), origins: 'same', devices: !isLoopbackName(host), remote }
  const handler = createHandler({ root, ...guard })
  const server = http.createServer((req, res) => {
    // No DNS rebinding: a page on another name that resolves here cannot read this folder.
    const v = checkRequest(req, guard)
    if (!v.ok) {
      res.statusCode = v.status
      return res.end(v.error)
    }
    let url: string
    try {
      url = decodeURIComponent((req.url ?? '/').split('?')[0])
    } catch {
      res.statusCode = 400
      return res.end()
    }
    if (url.startsWith(PREFIX + '/') && url.endsWith('.js')) {
      const f = path.join(dist, path.basename(url))
      if (fs.existsSync(f)) {
        res.setHeader('content-type', TYPES['.js'])
        res.setHeader('cache-control', 'no-store')
        return res.end(fs.readFileSync(f))
      }
    }
    if (url.startsWith(PREFIX)) return void handler(req, res)
    // Dotfiles (.env, .git) stay private, and a symlink cannot reach outside the folder.
    const file = resolveStatic(root, url)
    if (!file) {
      res.statusCode = 404
      return res.end('Not found')
    }
    const ext = path.extname(file).toLowerCase()
    res.setHeader('content-type', TYPES[ext] ?? 'application/octet-stream')
    res.setHeader('cache-control', 'no-store')
    if (ext === '.html') return res.end(injectRuntime(fs.readFileSync(file, 'utf8')))
    fs.createReadStream(file).pipe(res)
  })
  return new Promise((resolve, reject) => {
    let p = port
    const taken = () => {
      if (!o.strictPort && p < port + 20) {
        p++
        void attempt()
      } else reject(new Error(`Port ${p} is taken. Pick another with --port.`))
    }
    const attempt = async () => {
      // A loopback bind can succeed next to another app on 0.0.0.0 or ::, so look before binding.
      if ((await tcpOpen('127.0.0.1', p)) || (await tcpOpen('::1', p))) return taken()
      server.once('error', (e: any) => (e.code === 'EADDRINUSE' ? taken() : reject(e)))
      server.listen(p, host, () => resolve(server))
    }
    void attempt()
  })
}
