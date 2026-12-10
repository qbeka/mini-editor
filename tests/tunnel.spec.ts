// r3, defect 2 in a real browser: a Vite app with server.allowedHosts set for a tunnel. Chrome maps the tunnel
// name to 127.0.0.1, which is what cloudflared or ngrok do: the visitor arrives on loopback with the public Host.
// Without the opt-in the page works but saving is refused; with miniEditor({ allowRemote: true }) it saves and
// the dev server prints a warning.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { CHROME, ROOT, start, waitFor, type Proc } from './helpers'

const PKG = path.join(ROOT, 'packages/mini-editor')
const VITE = path.join(PKG, 'node_modules/vite/bin/vite.js')
const PORT = 47194
const TUNNEL = `demo-abc.trycloudflare.com`
const WORK = path.join(ROOT, 'test-results/tunnel-root')
const MAIN = path.join(WORK, 'main.ts')
const SOURCE = `import { tune } from '@qbeka/mini-editor'\n\ndocument.body.style.background = tune('demo.color', '#f4f1ea')\n`
const CONFIG = `import { miniEditor } from ${JSON.stringify(path.join(PKG, 'dist/vite.js'))}

export default {
  clearScreen: false,
  plugins: [miniEditor(process.env.ALLOW_REMOTE ? { allowRemote: true } : {})],
  server: { host: '127.0.0.1', port: ${PORT}, strictPort: true, allowedHosts: ['.trycloudflare.com'] },
}
`

test.use({ launchOptions: { executablePath: CHROME, args: [`--host-resolver-rules=MAP ${TUNNEL} 127.0.0.1`] } })
test.describe.configure({ mode: 'serial' })

let server: Proc | undefined

function vite(env: Record<string, string> = {}) {
  fs.rmSync(WORK, { recursive: true, force: true })
  fs.mkdirSync(path.join(WORK, 'node_modules/@qbeka'), { recursive: true })
  fs.symlinkSync(PKG, path.join(WORK, 'node_modules/@qbeka/mini-editor'))
  fs.writeFileSync(path.join(WORK, 'package.json'), JSON.stringify({ name: 'tunnel', private: true, type: 'module' }))
  fs.writeFileSync(path.join(WORK, 'index.html'), `<!doctype html>\n<html>\n  <head><link rel="icon" href="data:," /></head>\n  <body>\n    <script type="module" src="/main.ts"></script>\n  </body>\n</html>\n`)
  fs.writeFileSync(path.join(WORK, 'vite.config.mjs'), CONFIG)
  fs.writeFileSync(MAIN, SOURCE)
  return start(process.execPath, [VITE, '--config', 'vite.config.mjs'], { cwd: WORK, env })
}

/** Raw HTTP with a chosen Host, like the review's curl. */
function raw(route: string, host: string, headers: Record<string, string> = {}, body?: unknown) {
  return new Promise<{ status: number; body: any }>((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body)
    const r = http.request({ host: '127.0.0.1', port: PORT, path: '/__mini-editor' + route, method: data ? 'POST' : 'GET', headers: { host, ...(data ? { 'content-type': 'application/json' } : {}), ...headers } }, (res) => {
      let text = ''
      res.on('data', (c) => (text += c))
      res.on('end', () => {
        let j: any = null
        try {
          j = JSON.parse(text)
        } catch {}
        resolve({ status: res.statusCode!, body: j })
      })
    })
    r.on('error', reject)
    if (data) r.write(data)
    r.end()
  })
}

test.afterEach(async () => {
  await server?.stop()
  server = undefined
})
test.afterAll(() => fs.rmSync(WORK, { recursive: true, force: true }))

test('allowedHosts alone: the tunnel page loads and tunes, but gets no token and cannot save', async ({ page }) => {
  server = vite()
  await waitFor(`http://127.0.0.1:${PORT}/`, 60_000, server)
  await expect.poll(() => server!.log()).toContain('saving stays localhost-only')
  expect(server.log()).not.toContain('allowRemote is on')

  // The review's curl: a tunnel request from loopback.
  const ping = await raw('/ping', TUNNEL, { 'sec-fetch-site': 'same-origin' })
  expect(ping.status).toBe(403)
  expect(ping.body.token).toBeUndefined()
  const token = (await raw('/ping', `localhost:${PORT}`)).body.token
  expect(token).toBeTruthy()
  const write = await raw('/save', TUNNEL, { origin: `https://${TUNNEL}`, 'x-mini-editor-token': token }, { id: 'demo.color', kind: 'color', value: '#000001' })
  expect(write.status).toBe(403)
  expect(fs.readFileSync(MAIN, 'utf8')).toBe(SOURCE)

  // In the browser, through the tunnel name.
  await page.goto(`http://${TUNNEL}:${PORT}/`)
  await expect(page.locator('mini-editor .pill')).toBeAttached()
  await page.evaluate(() => (window as any).__MINI_EDITOR__.set('demo.color', '#000001'))
  expect(await page.evaluate(() => (window as any).__MINI_EDITOR__.entries.get('demo.color').value)).toBe('#000001')
  const [res] = await page.evaluate(() => (window as any).__MINI_EDITOR__.save())
  expect(res).toMatchObject({ ok: false, error: 'Saving only works when the app is opened on localhost.' })
  expect(fs.readFileSync(MAIN, 'utf8')).toBe(SOURCE)

  // The same app on localhost saves.
  await page.goto(`http://localhost:${PORT}/`)
  await expect(page.locator('mini-editor .pill')).toBeAttached()
  await page.evaluate(() => (window as any).__MINI_EDITOR__.set('demo.color', '#dfe9f5'))
  const [ok] = await page.evaluate(() => (window as any).__MINI_EDITOR__.save())
  expect(ok).toMatchObject({ ok: true, file: 'main.ts' })
  expect(fs.readFileSync(MAIN, 'utf8')).toBe(SOURCE.replace('#f4f1ea', '#dfe9f5'))
})

test('allowRemote: true: the tunnel page saves, and the dev server warns about it', async ({ page }) => {
  server = vite({ ALLOW_REMOTE: '1' })
  await waitFor(`http://127.0.0.1:${PORT}/`, 60_000, server)
  await expect.poll(() => server!.log()).toContain('miniEditor({ allowRemote }) is on: anyone who can open this dev server')
  expect(server.log()).not.toContain('saving stays localhost-only')

  await page.goto(`http://${TUNNEL}:${PORT}/`)
  await expect(page.locator('mini-editor .pill')).toBeAttached()
  await page.evaluate(() => (window as any).__MINI_EDITOR__.set('demo.color', '#000001'))
  const [res] = await page.evaluate(() => (window as any).__MINI_EDITOR__.save())
  expect(res).toMatchObject({ ok: true, file: 'main.ts' })
  expect(fs.readFileSync(MAIN, 'utf8')).toBe(SOURCE.replace('#f4f1ea', '#000001'))
  // A Host Vite does not allow is still stopped by Vite.
  expect((await raw('/ping', 'evil.example')).status).toBe(403)
})
