// Metro babel transformer: run the mini-editor transform on the source, then hand off upstream.
import { devTransform, strip } from './server/transform'

function upstream() {
  const p = process.env.MINI_EDITOR_UPSTREAM_TRANSFORMER
  const candidates = [p, '@expo/metro-config/babel-transformer', '@react-native/metro-babel-transformer', 'metro-react-native-babel-transformer']
  for (const c of candidates) {
    if (!c) continue
    try {
      return require(require.resolve(c, { paths: [process.env.MINI_EDITOR_ROOT ?? process.cwd()] }))
    } catch {}
  }
  throw new Error('[mini-editor] could not find the upstream Metro babel transformer')
}

export function transform(args: { src: string; filename: string; options: { dev?: boolean; projectRoot?: string } }) {
  const { src, filename, options } = args
  let code = src
  if (!filename.includes('node_modules')) {
    const root = options.projectRoot ?? process.env.MINI_EDITOR_ROOT ?? process.cwd()
    const out = options.dev ? devTransform(src, filename, { root, endpoint: process.env.MINI_EDITOR_ENDPOINT, token: process.env.MINI_EDITOR_TOKEN, react: true, tags: false }) : strip(src, filename)
    if (out) code = out.code
  }
  return upstream().transform({ ...args, src: code })
}

export function getCacheKey() {
  let up = ''
  try {
    up = upstream().getCacheKey?.() ?? ''
  } catch {}
  // Devices mode bakes the session token into transformed files, so a new session must not reuse them.
  return ['mini-editor-4', process.env.MINI_EDITOR_ENDPOINT ?? '', process.env.MINI_EDITOR_TOKEN ?? '', up].join(':')
}
