// Next.js: wrap your config. Dev starts the save sidecar and adds a loader for call-site hints and
// React hooks; production builds strip tune() with the same loader. Works with Turbopack and webpack.
import path from 'node:path'
import { argvPort, firstPort, startSidecar } from './server/sidecar'

export interface MiniEditorNextOptions {
  root?: string
  /** The sidecar's port (default 5199, or MINI_EDITOR_PORT). */
  port?: number
  /** The Next dev server's port. Only the app on this port may save. Defaults to PORT, then --port, then 3000. */
  appPort?: number
}

/** The port `next dev` serves on: Next sets PORT before it loads the config. */
export function nextPort(o: { appPort?: number } = {}): number {
  return firstPort(o.appPort, process.env.PORT, argvPort()) ?? 3000
}

type NextConfigInput<T> = T | ((phase: string, ctx: any) => T | Promise<T>)

const EXTS = ['js', 'jsx', 'ts', 'tsx', 'mjs', 'mts']
const DEV_PHASE = 'phase-development-server'
// Only files that mention tune( go through the loader; in dev also JSX, which gets source tags for Pick.
const CONTENT = /\btune\s*\(/
const DEV_CONTENT = /\btune\s*\(|<[a-z]|@qbeka\/mini-editor/
// This package itself (dist/ in a workspace resolves outside node_modules).
const PKG_DIR = path.resolve(__dirname, '..') + path.sep

export function withMiniEditor<T extends Record<string, any>>(config: NextConfigInput<T> = {} as T, o: MiniEditorNextOptions = {}) {
  return async (phase: string, ctx: any): Promise<T> => {
    const user: T = typeof config === 'function' ? await config(phase, ctx) : config
    return applyMiniEditor(user, { ...o, dev: phase === DEV_PHASE })
  }
}

export function applyMiniEditor<T extends Record<string, any>>(config: T, o: MiniEditorNextOptions & { dev: boolean }): T {
  const { dev } = o
  const root = path.resolve(o.root ?? process.cwd())
  // If another app holds this port the sidecar takes the next free one; the client finds it by pinging for this root.
  const port = o.port ?? (Number(process.env.MINI_EDITOR_PORT) || 5199)
  const endpoint = `http://localhost:${port}/__mini-editor`
  if (dev && !process.env.MINI_EDITOR_NO_SIDECAR) startSidecar({ root, port, appPort: nextPort(o) }).catch((e) => console.warn('[mini-editor] sidecar:', e?.message ?? e))
  const loader = require.resolve('./next-loader.cjs')
  const options = { root, dev, endpoint }
  // Hooks only in the browser graph: server components cannot call them, SSR renders the literal.
  const rule = (hooks: boolean) => ({
    condition: { all: [hooks ? 'browser' : { not: 'browser' }, { not: 'foreign' }, { content: dev ? DEV_CONTENT : CONTENT }] },
    loaders: [{ loader, options: { ...options, hooks } }],
  })
  const rules: Record<string, any> = {}
  for (const e of EXTS) {
    const key = `*.${e}`
    const mine = [rule(true), rule(false)]
    const theirs = config.turbopack?.rules?.[key]
    rules[key] = theirs ? [...mine, ...(Array.isArray(theirs) ? theirs : [theirs])] : mine
  }
  const userWebpack = config.webpack
  return {
    ...config,
    turbopack: {
      ...config.turbopack,
      // Turbopack and webpack do not resolve the `development` export condition, so point at the dev runtime.
      resolveAlias: dev ? { ...config.turbopack?.resolveAlias, '@qbeka/mini-editor': '@qbeka/mini-editor/dev' } : config.turbopack?.resolveAlias,
      rules: { ...config.turbopack?.rules, ...rules },
    },
    webpack(cfg: any, ctx: any) {
      if (dev) cfg.resolve.alias = { ...cfg.resolve.alias, '@qbeka/mini-editor$': require.resolve('@qbeka/mini-editor/dev', { paths: [root] }) }
      cfg.module.rules.unshift({
        test: /\.(m?[jt]sx?)$/,
        enforce: 'pre',
        exclude: [/node_modules/, PKG_DIR],
        use: [{ loader, options: { ...options, hooks: !ctx.isServer } }],
      })
      return userWebpack ? userWebpack(cfg, ctx) : cfg
    },
  }
}

export default withMiniEditor
