// The Metro adapter as Metro loads it: the built CJS files (run `pnpm build` first).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const dist = path.resolve(__dirname, '../dist')
const ENV = ['NODE_ENV', 'MINI_EDITOR_NO_SIDECAR', 'MINI_EDITOR_ROOT', 'MINI_EDITOR_ENDPOINT', 'MINI_EDITOR_UPSTREAM_TRANSFORMER', 'MINI_EDITOR_TOKEN', 'MINI_EDITOR_HOST']
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]))
afterEach(() => {
  for (const k of ENV) saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k])
})

// A stand-in for Expo's babel transformer that records what it was given.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-editor-metro-'))
const upstreamPath = path.join(tmp, 'upstream.cjs')
fs.writeFileSync(
  upstreamPath,
  `module.exports = { calls: [], transform(args) { module.exports.calls.push(args); return { ast: null, code: args.src } }, getCacheKey() { return 'upstream-key' } }`,
)

const APP = `import { spring, tune } from '@qbeka/mini-editor'
export default function App() {
  const s = tune('card.spring', spring({ stiffness: 300, damping: 30 }))
  const r = tune('card.radius', 12, { min: 0, max: 32 })
  return null
}
export const offset = tune('card.offset', 48)
`

let metro: any, transformer: any, upstream: any
beforeAll(() => {
  expect(fs.existsSync(path.join(dist, 'metro.cjs')), 'run `pnpm --filter mini-editor build` first').toBe(true)
  metro = require(path.join(dist, 'metro.cjs'))
  transformer = require(path.join(dist, 'metro-transformer.cjs'))
  upstream = require(upstreamPath)
})

function configure(env: string) {
  process.env.NODE_ENV = env
  process.env.MINI_EDITOR_NO_SIDECAR = '1'
  const fallback: any[] = []
  const config = metro.withMiniEditor(
    { projectRoot: tmp, transformer: { babelTransformerPath: upstreamPath }, resolver: {} },
    { host: '10.0.0.5', port: 5299 },
  )
  const context = { resolveRequest: (_c: any, name: string, platform: string) => (fallback.push([name, platform]), { type: 'sourceFile', filePath: `/resolved/${name}` }) }
  return { config, resolve: (name: string, platform = 'ios') => config.resolver.resolveRequest(context, name, platform), fallback }
}

describe('withMiniEditor (metro)', () => {
  it('maps mini-editor to the native runtime in dev', () => {
    const { config, resolve, fallback } = configure('development')
    expect(resolve('@qbeka/mini-editor')).toEqual({ type: 'sourceFile', filePath: path.join(dist, 'native.js') })
    expect(fs.existsSync(path.join(dist, 'native.js'))).toBe(true)
    // Expo web has a DOM: the in-page panel
    expect(resolve('@qbeka/mini-editor', 'web')).toEqual({ type: 'sourceFile', filePath: path.join(dist, 'dev.js') })
    // Everything else, subpaths included, goes through Metro's resolver.
    expect(resolve('@qbeka/mini-editor/react')).toEqual({ type: 'sourceFile', filePath: '/resolved/@qbeka/mini-editor/react' })
    expect(resolve('react-native')).toEqual({ type: 'sourceFile', filePath: '/resolved/react-native' })
    expect(fallback).toEqual([['@qbeka/mini-editor/react', 'ios'], ['react-native', 'ios']])
    expect(config.transformer.babelTransformerPath).toBe(path.join(dist, 'metro-transformer.cjs'))
    expect(process.env.MINI_EDITOR_UPSTREAM_TRANSFORMER).toBe(upstreamPath)
    expect(process.env.MINI_EDITOR_ENDPOINT).toBe('http://10.0.0.5:5299/__mini-editor')
  })

  it('leaves mini-editor to package exports in production', () => {
    const { resolve, fallback } = configure('production')
    expect(resolve('@qbeka/mini-editor')).toEqual({ type: 'sourceFile', filePath: '/resolved/@qbeka/mini-editor' })
    expect(fallback).toEqual([['@qbeka/mini-editor', 'ios']])
  })

  it('keeps a resolveRequest from the user config', () => {
    process.env.NODE_ENV = 'development'
    process.env.MINI_EDITOR_NO_SIDECAR = '1'
    const seen: string[] = []
    const config = metro.withMiniEditor({ projectRoot: tmp, resolver: { resolveRequest: (_c: any, n: string) => (seen.push(n), { type: 'empty' }) } })
    expect(config.resolver.resolveRequest({}, 'lodash', 'ios')).toEqual({ type: 'empty' })
    expect(config.resolver.resolveRequest({}, '@qbeka/mini-editor', 'ios').filePath).toBe(path.join(dist, 'native.js'))
    expect(seen).toEqual(['lodash'])
  })
})

describe('metro transformer', () => {
  const file = () => path.join(tmp, 'App.tsx')

  it('dev: adds call-site hints, the endpoint and the hook, then delegates upstream', () => {
    configure('development')
    upstream.calls.length = 0
    const out = transformer.transform({ src: APP, filename: file(), options: { dev: true, projectRoot: tmp, platform: 'ios' } })
    expect(upstream.calls).toHaveLength(1)
    const src: string = upstream.calls[0].src
    expect(out.code).toBe(src)
    expect(upstream.calls[0].filename).toBe(file())
    expect(upstream.calls[0].options.platform).toBe('ios')
    expect(src).toContain('globalThis.__MINI_EDITOR_ENDPOINT__ ??= "http://10.0.0.5:5299/__mini-editor";')
    // The device scans for this root's id when the sidecar had to move off a taken port. Never the path itself.
    expect(src).toMatch(/globalThis\.__MINI_EDITOR_ROOT_ID__ \?\?= "[0-9a-f]{12}";/)
    expect(src).not.toContain(tmp)
    // Not in devices mode: the simulator reads the token from /ping, so the bundle carries none.
    expect(src).not.toContain('__MINI_EDITOR_TOKEN__')
    expect(src).toContain('import "@qbeka/mini-editor";\nimport { useTune as __useTune } from "@qbeka/mini-editor/react";')
    // Component level calls become the hook, module level stays tune.
    expect(src).toContain(`__useTune('card.spring', spring({ stiffness: 300, damping: 30 }), undefined, "App.tsx:3")`)
    expect(src).toContain(`__useTune('card.radius', 12, { min: 0, max: 32 }, "App.tsx:4")`)
    expect(src).toContain(`export const offset = tune('card.offset', 48, undefined, "App.tsx:7")`)
  })

  it('prod: strips tune() to the literal, then delegates upstream', () => {
    configure('production')
    upstream.calls.length = 0
    transformer.transform({ src: APP, filename: file(), options: { dev: false, projectRoot: tmp } })
    const src: string = upstream.calls[0].src
    expect(src).toBe(`import { spring } from '@qbeka/mini-editor'
export default function App() {
  const s = (spring({ stiffness: 300, damping: 30 }))
  const r = (12)
  return null
}
export const offset = (48)
`)
  })

  it('does not touch node_modules', () => {
    configure('development')
    upstream.calls.length = 0
    const filename = path.join(tmp, 'node_modules/lib/index.js')
    transformer.transform({ src: APP, filename, options: { dev: true, projectRoot: tmp } })
    expect(upstream.calls[0].src).toBe(APP)
  })

  it('chains the upstream cache key', () => {
    configure('development')
    expect(transformer.getCacheKey()).toBe('mini-editor-4:http://10.0.0.5:5299/__mini-editor::upstream-key')
  })

})

describe('devices mode (metro)', () => {
  const file = () => path.join(tmp, 'App.tsx')

  it('off by default: localhost endpoint, no token in the bundle', () => {
    process.env.NODE_ENV = 'development'
    process.env.MINI_EDITOR_NO_SIDECAR = '1'
    delete process.env.MINI_EDITOR_HOST
    metro.withMiniEditor({ projectRoot: tmp, transformer: { babelTransformerPath: upstreamPath }, resolver: {} }, { port: 5299 })
    expect(process.env.MINI_EDITOR_ENDPOINT).toBe('http://localhost:5299/__mini-editor')
    expect(process.env.MINI_EDITOR_TOKEN).toBeUndefined()
  })

  for (const how of ['option', 'env'] as const) {
    it(`on with ${how === 'option' ? '{ devices: true }' : 'MINI_EDITOR_HOST=0.0.0.0'}: LAN endpoint, the token baked in and part of the cache key`, () => {
      process.env.NODE_ENV = 'development'
      process.env.MINI_EDITOR_NO_SIDECAR = '1'
      if (how === 'env') process.env.MINI_EDITOR_HOST = '0.0.0.0'
      metro.withMiniEditor({ projectRoot: tmp, transformer: { babelTransformerPath: upstreamPath }, resolver: {} }, { port: 5299, host: '10.0.0.5', devices: how === 'option' || undefined })
      const token = process.env.MINI_EDITOR_TOKEN!
      expect(token).toMatch(/^[\w-]{32}$/)
      upstream.calls.length = 0
      transformer.transform({ src: APP, filename: file(), options: { dev: true, projectRoot: tmp } })
      expect(upstream.calls[0].src).toContain(`globalThis.__MINI_EDITOR_TOKEN__ = ${JSON.stringify(token)};`)
      expect(transformer.getCacheKey()).toContain(token)
    })
  }
})
