// Production builds ship zero editor bytes. Build the Vite + React example twice: as written
// (with tune() calls) and after `clean` (plain literals, no mini-editor at all), then compare.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import { describe, expect, it } from 'vitest'
import { miniEditor } from '../src/vite'
import { cleanSource } from '../src/cli/clean'

const APP = path.resolve(__dirname, '../../../examples/vite-react')
const MARKERS = ['__MINI_EDITOR__', 'attachShadow', '__useTune', '/__mini-editor', 'mini-editor:theme', 'Save', 'springEasing', 'Revert']

function js(dir: string) {
  const files = fs.readdirSync(path.join(dir, 'assets')).filter((f) => f.endsWith('.js'))
  const code = files.map((f) => fs.readFileSync(path.join(dir, 'assets', f), 'utf8')).join('\n')
  return { code, bytes: Buffer.byteLength(code), gzip: zlib.gzipSync(code).length }
}

describe('production bundle', () => {
  it('contains no editor code and costs only the helpers', { timeout: 120_000 }, async () => {
    const tmp = path.join(APP, '.bundle-test')
    fs.rmSync(tmp, { recursive: true, force: true })
    // cleaned copy
    const clean = path.join(tmp, 'clean')
    fs.mkdirSync(path.join(clean, 'src'), { recursive: true })
    fs.copyFileSync(path.join(APP, 'index.html'), path.join(clean, 'index.html'))
    for (const f of fs.readdirSync(path.join(APP, 'src'))) {
      const src = fs.readFileSync(path.join(APP, 'src', f), 'utf8')
      fs.writeFileSync(path.join(clean, 'src', f), /\.[jt]sx?$/.test(f) ? cleanSource(src, f).code : src)
    }
    expect(fs.readFileSync(path.join(clean, 'src/App.tsx'), 'utf8')).not.toContain('@qbeka/mini-editor')

    // what `vite build` sets; vitest runs with NODE_ENV=test
    const prevEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'
    const common = { logLevel: 'silent' as const, configFile: false as const, mode: 'production' }
    await build({ ...common, root: APP, plugins: [miniEditor(), react()], build: { outDir: path.join(tmp, 'tuned'), emptyOutDir: true } })
    await build({ ...common, root: clean, plugins: [react()], build: { outDir: path.join(tmp, 'plain'), emptyOutDir: true } })
    process.env.NODE_ENV = prevEnv
    const tuned = js(path.join(tmp, 'tuned'))
    const plain = js(path.join(tmp, 'plain'))
    const hits = MARKERS.filter((m) => tuned.code.includes(m))
    const result = { tuned: { bytes: tuned.bytes, gzip: tuned.gzip }, plain: { bytes: plain.bytes, gzip: plain.gzip }, deltaBytes: tuned.bytes - plain.bytes, deltaGzip: tuned.gzip - plain.gzip, markers: hits }
    console.log('bundle', JSON.stringify(result))
    fs.mkdirSync(path.resolve(__dirname, '../../../.bench'), { recursive: true })
    fs.writeFileSync(path.resolve(__dirname, '../../../.bench/bundle.json'), JSON.stringify(result, null, 2))
    expect(hits).toEqual([])
    // What remains is the three helper functions the app calls (spring, bezier, box).
    expect(result.deltaGzip).toBeLessThan(400)
    fs.rmSync(tmp, { recursive: true, force: true })
  })
})
