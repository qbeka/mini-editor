// webpack/turbopack loader used by withMiniEditor.
import path from 'node:path'
import { devTransform, strip } from './server/transform'

const PKG_DIR = path.resolve(__dirname, '..') + path.sep

interface LoaderOptions { root: string; dev: boolean; endpoint?: string; hooks?: boolean }

export default function miniEditorLoader(this: any, code: string, map: any) {
  const o: LoaderOptions = (this.getOptions ? this.getOptions() : this.query) ?? {}
  const file: string = this.resourcePath
  if (!file || /[\\/]node_modules[\\/]/.test(file) || file.startsWith(PKG_DIR)) return this.callback(null, code, map)
  const out = o.dev ? devTransform(code, file, { root: o.root, endpoint: o.endpoint, react: o.hooks !== false }) : strip(code, file)
  if (!out) return this.callback(null, code, map)
  this.callback(null, out.code, out.map)
}
