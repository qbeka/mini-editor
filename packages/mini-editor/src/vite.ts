// Vite plugin. Dev: save endpoint + call-site hints + React hook rewrite. Build: strip tune().
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import type { Plugin } from 'vite'
import { createHandler } from './server/handler'
import { REMOTE_WARNING, remoteHostsIn } from './server/guard'
import { devTransform, strip } from './server/transform'

export interface MiniEditorViteOptions {
  /** Project root that saves may write into. Defaults to Vite's root. */
  root?: string
  /**
   * Let pages opened through a tunnel, another host name or your LAN save. Off by default: saving answers only
   * localhost, whatever server.allowedHosts says. true: every host Vite itself lets in (server.allowedHosts).
   * A list (".trycloudflare.com"): only these names, a leading dot matches subdomains. This grants write access
   * to tuned values in your source to everyone who can reach those hosts.
   */
  allowRemote?: boolean | string[]
}

let warnedHosts = false

const JS = /\.(m?[jt]sx?|cjs|cts)$/

export function miniEditor(o: MiniEditorViteOptions = {}): Plugin {
  let root = ''
  let serve = false
  let react: boolean | undefined
  const ownWrites = new Map<string, string>()
  return {
    name: 'mini-editor',
    enforce: 'pre',
    config(c, env) {
      // The dev transform adds imports of the package that Vite's dependency scan cannot see. Found late,
      // they trigger a re-optimize and a reload that crashes React on the first load. Prebundle them up front.
      if (env.command !== 'serve') return
      const include = prebundle(path.resolve(o.root ?? c.root ?? process.cwd()))
      if (include.length) return { optimizeDeps: { include } }
    },
    configResolved(c) {
      root = path.resolve(o.root ?? c.root)
      serve = c.command === 'serve'
      react = usesReact(root)
    },
    configureServer(server) {
      // Vite's cors middleware (which answers preflights itself) and its host check (server.allowedHosts, skipped
      // with https) run before this handler. After them the save route applies its own rules, whatever server.cors
      // and server.allowedHosts say: same origin only, a loopback Host from a loopback peer, and a session token the
      // page reads from /ping. The token never appears in served JS, so a cross-origin module import cannot see it.
      // allowRemote is the only way past localhost.
      const log = server.config.logger
      const remote = o.allowRemote === true ? true : Array.isArray(o.allowRemote) && o.allowRemote.length ? o.allowRemote : undefined
      if (remote) log.warn(REMOTE_WARNING('miniEditor({ allowRemote })'), { timestamp: true })
      else if (remoteHostsIn(server.config.server.allowedHosts) && !warnedHosts) {
        warnedHosts = true
        log.warn('[mini-editor] server.allowedHosts lets other hosts open this dev server, but saving stays localhost-only. To save from them too, set miniEditor({ allowRemote: true }).', { timestamp: true })
      }
      server.middlewares.use(createHandler({ root, origins: 'same', remote, onWrite: (file, code) => ownWrites.set(path.normalize(file), code) }))
    },
    transformIndexHtml: {
      order: 'pre',
      // Every page gets the editor in dev, so Pick works before the first tune() call. Builds never see this.
      handler: () => (serve ? [{ tag: 'script', attrs: { type: 'module' }, children: BOOT, injectTo: 'head' as const }] : undefined),
    },
    async handleHotUpdate(ctx) {
      // The overlay already shows a saved value, so skip the reload that our own write would cause.
      const mine = ownWrites.get(path.normalize(ctx.file))
      if (mine === undefined) return
      ownWrites.delete(path.normalize(ctx.file))
      if ((await ctx.read()) === mine) return []
    },
    transform(code, id) {
      const [file, query = ''] = id.split('?')
      const htmlProxy = query.includes('html-proxy')
      if (/(^|&)(raw|url|worker|sharedworker|inline)(&|=|$)/.test(query)) return
      if (!htmlProxy && (!JS.test(file) || file.includes('/node_modules/'))) return
      if (file.includes('/mini-editor/dist/') || file.includes('/packages/mini-editor/src/')) return
      const name = htmlProxy ? file + '.js' : file
      const out = serve ? devTransform(code, name, { root, react: react || undefined }) : strip(code, name)
      return out ?? undefined
    },
  }
}

const PKG = '@qbeka/mini-editor'
const BOOT = `import { start } from '${PKG}'; start()`
const LINE2 = ['three/examples/jsm/lines/Line2.js', 'three/examples/jsm/lines/LineMaterial.js', 'three/examples/jsm/lines/LineGeometry.js']

/**
 * Entries to prebundle. Empty when the package is linked from a workspace (not under node_modules):
 * Vite then serves it as source, finds its imports as it goes, and picks up rebuilds without a stale cache.
 */
export function prebundle(root: string): string[] {
  let dir: string
  try {
    dir = fs.realpathSync(path.dirname(createRequire(path.join(root, 'package.json')).resolve(`${PKG}/package.json`)))
  } catch {
    return []
  }
  if (!dir.split(path.sep).includes('node_modules')) return []
  const deps = projectDeps(root)
  const out = [PKG]
  if ('react' in deps) out.push(`${PKG}/react`)
  // r3f imports three's Line2 files for the scene-mode curve; found late they would trigger a reload too.
  if ('three' in deps || '@react-three/fiber' in deps) out.push(`${PKG}/r3f`, ...LINE2)
  return out
}

function projectDeps(root: string): Record<string, string> {
  let dir = root
  for (let i = 0; i < 6; i++) {
    const pj = path.join(dir, 'package.json')
    if (fs.existsSync(pj)) {
      try {
        const j = JSON.parse(fs.readFileSync(pj, 'utf8'))
        return { ...j.dependencies, ...j.devDependencies, ...j.peerDependencies }
      } catch {
        return {}
      }
    }
    const up = path.dirname(dir)
    if (up === dir) break
    dir = up
  }
  return {}
}

/** Does the project depend on React? Then use* functions in .ts files are hooks too. */
export function usesReact(root: string): boolean {
  return 'react' in projectDeps(root)
}

export default miniEditor
