// Expo / React Native: wrap your Metro config. Dev starts the sidecar (panel + device relay) and points
// `@qbeka/mini-editor` at the native runtime (the in-page panel on web); production bundles strip tune() in the transformer.
import path from 'node:path'
import { bindHost, isLoopbackName, newToken } from './server/guard'
import { argvPort, firstPort, lanAddress, startSidecar } from './server/sidecar'

export interface MiniEditorMetroOptions {
  root?: string
  port?: number
  /** Host the app uses to reach the sidecar. Defaults to localhost, or the LAN address in devices mode. */
  host?: string
  /**
   * Physical phones on the LAN. The sidecar then listens on 0.0.0.0 (or MINI_EDITOR_HOST) and the bundle carries
   * the session token. Same as setting MINI_EDITOR_HOST=0.0.0.0. Off by default: simulators reach localhost.
   */
  devices?: boolean
  /** Metro's port. Only Expo web on this port (and apps, which send no Origin) may save. Defaults to RCT_METRO_PORT, --port, the config, then 8081. */
  appPort?: number
}

/** The port Metro serves on. Expo sets RCT_METRO_PORT before it loads the Metro config. */
export function metroPort(config: { server?: { port?: number } } = {}, o: { appPort?: number } = {}): number {
  return firstPort(o.appPort, process.env.RCT_METRO_PORT, argvPort(), config.server?.port) ?? 8081
}

export function withMiniEditor<T extends Record<string, any>>(config: T, o: MiniEditorMetroOptions = {}): T {
  const dev = process.env.NODE_ENV !== 'production'
  const root = path.resolve(o.root ?? config.projectRoot ?? process.cwd())
  // If another app holds this port the sidecar takes the next free one; the device finds it by pinging for this root.
  const port = o.port ?? (Number(process.env.MINI_EDITOR_PORT) || 5199)
  const asked = bindHost()
  const devices = !!o.devices || !isLoopbackName(asked)
  const host = devices ? (isLoopbackName(asked) ? '0.0.0.0' : asked) : '127.0.0.1'
  // One token per Metro session. In devices mode the transformer bakes it into the bundle (a phone cannot read /ping).
  const token = process.env.MINI_EDITOR_TOKEN || newToken()
  if (dev && !process.env.MINI_EDITOR_NO_SIDECAR) startSidecar({ root, port, host, token, appPort: metroPort(config, o) }).catch((e) => console.warn('[mini-editor] sidecar:', e?.message ?? e))
  process.env.MINI_EDITOR_ROOT = root
  process.env.MINI_EDITOR_ENDPOINT = `http://${o.host ?? (devices ? lanAddress() : 'localhost')}:${port}/__mini-editor`
  if (devices) process.env.MINI_EDITOR_TOKEN = token
  else delete process.env.MINI_EDITOR_TOKEN
  process.env.MINI_EDITOR_UPSTREAM_TRANSFORMER = config.transformer?.babelTransformerPath ?? ''
  const native = path.join(__dirname, 'native.js')
  // Expo web has a DOM: the panel opens in the page itself, as in a Vite app
  const web = path.join(__dirname, 'dev.js')
  const upstreamResolve = config.resolver?.resolveRequest
  return {
    ...config,
    transformer: { ...config.transformer, babelTransformerPath: require.resolve('./metro-transformer.cjs') },
    resolver: {
      ...config.resolver,
      resolveRequest(context: any, moduleName: string, platform: string) {
        if (dev && moduleName === '@qbeka/mini-editor') return { type: 'sourceFile', filePath: platform === 'web' ? web : native }
        return upstreamResolve ? upstreamResolve(context, moduleName, platform) : context.resolveRequest(context, moduleName, platform)
      },
    },
  }
}

export default withMiniEditor
