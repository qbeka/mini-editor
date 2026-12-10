// The editor comes up on every dev page, before any tune() call, so Pick works on a page without tunables.
// Builds and statically hosted pages never get it.
import fs from 'node:fs'
import path from 'node:path'
import { build, createServer } from 'vite'
import { describe, expect, it } from 'vitest'
import { miniEditor } from '../src/vite'
import { injectRuntime } from '../src/cli/serve'
import { Store } from '../src/store'

const BOOT = `import { start } from '@qbeka/mini-editor'; start()`

describe('boot', () => {
  it('wake() boots once, and a later tune() does not boot again', () => {
    let boots = 0
    const s = new Store(() => boots++)
    s.wake()
    s.wake()
    s.read('a.b', 1)
    expect(boots).toBe(1)
  })

  it('serve puts the boot script after the import map, with or without one in the page', () => {
    const bare = injectRuntime('<html><head><title>x</title></head><body></body></html>')
    expect(bare.indexOf('importmap')).toBeLessThan(bare.indexOf(BOOT))
    const mapped = injectRuntime('<html><head><script type="importmap">{"imports":{"@qbeka/mini-editor":"./mini-editor.js"}}</script></head></html>')
    expect(mapped).toContain('"@qbeka/mini-editor":"/__mini-editor/dev.js"')
    expect(mapped.indexOf('importmap')).toBeLessThan(mapped.indexOf(BOOT))
  })

  it('Vite serves the boot script in dev and leaves it out of the build', { timeout: 60_000 }, async () => {
    // inside the package, so the boot import resolves to this package itself
    fs.mkdirSync(path.join(__dirname, '.tmp'), { recursive: true })
    const root = fs.mkdtempSync(path.join(__dirname, '.tmp', 'boot-'))
    fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html><html><head><title>x</title></head><body><script type="module" src="/main.js"></script></body></html>')
    fs.writeFileSync(path.join(root, 'main.js'), 'document.body.append("hi")\n')
    const v = await createServer({ configFile: false, root, logLevel: 'silent', appType: 'spa', optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, hmr: false, ws: false }, plugins: [miniEditor()] })
    const html = await v.transformIndexHtml('/index.html', fs.readFileSync(path.join(root, 'index.html'), 'utf8'))
    // Vite moves an inline module script into an html-proxy module
    const proxy = /src="(\/index\.html\?html-proxy[^"]*)"/.exec(html)?.[1]?.replace(/&amp;/g, '&')
    expect(proxy).toBeTruthy()
    const mod = await v.transformRequest(proxy!)
    await v.close()
    expect(mod?.code).toContain('start()')
    await build({ configFile: false, root, logLevel: 'silent', plugins: [miniEditor()], build: { outDir: path.join(root, 'dist') } })
    const built = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8')
    expect(built).not.toContain('mini-editor')
    expect(built).not.toContain('start()')
    fs.rmSync(root, { recursive: true, force: true })
  })
})

describe('script tag', () => {
  it('the copy jsDelivr serves from the repo is the current build', () => {
    const built = fs.readFileSync(path.join(__dirname, '../dist/pick.js'), 'utf8')
    const served = fs.readFileSync(path.join(__dirname, '../../../cdn/pick.js'), 'utf8')
    expect(served === built, 'cdn/pick.js is stale: run pnpm build').toBe(true)
    expect(built).not.toMatch(/\bimport\s*\(|^import /m)
  })
})
