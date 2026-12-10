// The r2 attack in a real browser: a foreign site, and a rebinding name that resolves to 127.0.0.1, try to
// write source through the sidecar (Next, Metro) and through `mini-editor serve` (same rules as the Vite plugin).
// Chrome maps evil.test to 127.0.0.1, the worst case: the attacker's page is served from this machine.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { CHROME, lanIp, ROOT, tcpOpen } from './helpers'

const DIST = path.join(ROOT, 'packages/mini-editor/dist')
const SIDECAR = 47018
const SERVE = 47016
const EVIL = 47019 // the attacker's page, also played as "another local dev server" on localhost
const APP = 47017 // the app the sidecar is pinned to (Next on 3000 in real life)
const WORK = path.join(ROOT, 'test-results/security-root')
const CARD = path.join(WORK, 'card.tsx')
const PAGE = path.join(WORK, 'index.html')
const SOURCE = `import { tune, spring } from '@qbeka/mini-editor'\nexport const radius = tune('card.radius', 12)\nexport const s = tune('card.spring', spring({ stiffness: 300, damping: 30 }))\n`
const HTML = `<!doctype html>\n<html>\n  <body>\n    <script type="module">\n      import { tune } from '@qbeka/mini-editor'\n      document.body.style.background = tune('page.bg', '#f4f1ea')\n    </script>\n  </body>\n</html>\n`

test.use({ launchOptions: { executablePath: CHROME, args: ['--host-resolver-rules=MAP evil.test 127.0.0.1'] } })
test.describe.configure({ mode: 'serial' })

let sidecar: { close: () => void; token: string }
let served: http.Server
let evil: http.Server
let app: http.Server

test.beforeAll(async () => {
  fs.rmSync(WORK, { recursive: true, force: true })
  fs.mkdirSync(WORK, { recursive: true })
  fs.writeFileSync(CARD, SOURCE)
  fs.writeFileSync(PAGE, HTML)
  const { startSidecar } = await import(path.join(DIST, 'sidecar.js'))
  fs.writeFileSync(path.join(WORK, '.env'), 'SECRET=1\n')
  sidecar = await startSidecar({ root: WORK, port: SIDECAR, strictPort: true, quiet: true, appPort: APP })
  const page = (title: string) => (_req: http.IncomingMessage, res: http.ServerResponse) => {
    res.setHeader('content-type', 'text/html')
    res.end(`<!doctype html><title>${title}</title><p>hello</p>`)
  }
  evil = http.createServer(page('evil'))
  app = http.createServer(page('app'))
  await new Promise<void>((resolve) => evil.listen(EVIL, '127.0.0.1', resolve))
  await new Promise<void>((resolve) => app.listen(APP, '127.0.0.1', resolve))
})

test.afterAll(() => {
  sidecar?.close()
  served?.close()
  evil?.close()
  app?.close()
})

/** From the attacker's page: try every request shape a page can make. Returns what the page could read. */
async function attack(page: import('@playwright/test').Page, base: string) {
  await page.goto(`http://evil.test:${EVIL}/`)
  return page.evaluate(async (base) => {
    const out: Record<string, string> = {}
    const body = JSON.stringify({ id: 'card.spring', kind: 'spring', value: { stiffness: '1 })); console.log(1); (({ a: 1', damping: 30 } })
    const tryIt = async (name: string, f: () => Promise<Response>) => {
      try {
        const r = await f()
        out[name] = `${r.type} ${r.status} ${r.type === 'opaque' ? '' : await r.text()}`
      } catch (e: any) {
        out[name] = 'blocked'
      }
    }
    await tryIt('ping', () => fetch(base + '/ping'))
    await tryIt('save', () => fetch(base + '/save', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mini-editor-token': 'guess' }, body }))
    // A simple request skips the preflight: the browser sends it, the server must refuse it.
    // A valid value, so only the Origin and token checks can stop it.
    await tryIt('simple', () => fetch(base + '/save', { method: 'POST', mode: 'no-cors', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ id: 'card.radius', kind: 'number', value: 31 }) }))
    return out
  }, base)
}

test('a foreign site cannot read the token or write through the sidecar', async ({ page }) => {
  const out = await attack(page, `http://localhost:${SIDECAR}/__mini-editor`)
  expect(out.ping).toBe('blocked')
  expect(out.save).toBe('blocked')
  expect(out.simple).toMatch(/^opaque/)
  expect(fs.readFileSync(CARD, 'utf8')).toBe(SOURCE)
  // The sidecar is not on the LAN.
  const lan = lanIp()
  if (lan) expect(await tcpOpen(lan, SIDECAR)).toBe(false)
})

test('a rebinding name that resolves to 127.0.0.1 is refused by the sidecar', async ({ page }) => {
  const r = await page.goto(`http://evil.test:${SIDECAR}/`)
  expect(r?.status()).toBe(403)
  const ping = await page.evaluate(async () => {
    const r = await fetch('/__mini-editor/ping')
    return { status: r.status, text: await r.text() }
  })
  expect(ping.status).toBe(403)
  expect(ping.text).not.toContain(sidecar.token)
  const save = await page.evaluate(async (token) => {
    const r = await fetch('/__mini-editor/save', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mini-editor-token': token }, body: JSON.stringify({ id: 'card.radius', kind: 'number', value: 31 }) })
    return r.status
  }, sidecar.token)
  expect(save).toBe(403)
  expect(fs.readFileSync(CARD, 'utf8')).toBe(SOURCE)
})

test('the sidecar answers only the app on its own port, not another local dev server', async ({ page }) => {
  const tryFrom = async (origin: string) => {
    await page.goto(origin + '/')
    return page.evaluate(async (base) => {
      try {
        const r = await fetch(base + '/ping')
        return (await r.json()).token ?? 'no token'
      } catch {
        return 'blocked'
      }
    }, `http://localhost:${SIDECAR}/__mini-editor`)
  }
  expect(await tryFrom(`http://localhost:${EVIL}`)).toBe('blocked')
  expect(await tryFrom(`http://127.0.0.1:${EVIL}`)).toBe('blocked')
  expect(await tryFrom(`http://localhost:${APP}`)).toBe(sidecar.token)
  expect(await tryFrom(`http://127.0.0.1:${APP}`)).toBe(sidecar.token)
  // The app saves.
  const status = await page.evaluate(async ([base, token]) => {
    const r = await fetch(base + '/save', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mini-editor-token': token }, body: JSON.stringify({ id: 'card.radius', kind: 'number', value: 14 }) })
    return r.status
  }, [`http://localhost:${SIDECAR}/__mini-editor`, sidecar.token])
  expect(status).toBe(200)
  expect(fs.readFileSync(CARD, 'utf8')).toBe(SOURCE.replace("tune('card.radius', 12)", "tune('card.radius', 14)"))
  fs.writeFileSync(CARD, SOURCE)
})

test('the remote panel on localhost still gets the token and connects', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`http://localhost:${SIDECAR}/`)
  await expect.poll(() => page.evaluate(() => (window as any).__MINI_EDITOR__?.endpoint)).toBe(`http://localhost:${SIDECAR}/__mini-editor`)
  const r = await page.evaluate(async () => (await fetch('/__mini-editor/ping')).json())
  expect(r.token).toBe(sidecar.token)
  expect(errors).toEqual([])
})

test.describe('mini-editor serve (same rules as the Vite plugin)', () => {
  test.beforeAll(async () => {
    const { spawn } = await import('node:child_process')
    const child = spawn(process.execPath, [path.join(DIST, 'cli.js'), 'serve', '.', '--port', String(SERVE)], { cwd: WORK, stdio: 'ignore' })
    served = { close: () => child.kill() } as any
    for (let i = 0; i < 60 && !(await tcpOpen('127.0.0.1', SERVE)); i++) await new Promise((r) => setTimeout(r, 200))
  })

  test('a foreign site cannot save, and a rebinding name cannot even load the page', async ({ page }) => {
    const out = await attack(page, `http://localhost:${SERVE}/__mini-editor`)
    expect(out.ping).toBe('blocked')
    expect(out.save).toBe('blocked')
    expect(out.simple).toMatch(/^opaque/)
    expect(fs.readFileSync(CARD, 'utf8')).toBe(SOURCE)
    const r = await page.goto(`http://evil.test:${SERVE}/`)
    expect(r?.status()).toBe(403)
    const lan = lanIp()
    if (lan) expect(await tcpOpen(lan, SERVE)).toBe(false)
  })

  test('dotfiles stay private', async ({ page }) => {
    for (const p of ['/.env', '/%2eenv', '/.git/config']) {
      const r = await page.goto(`http://localhost:${SERVE}${p}`)
      expect(r?.status(), p).toBe(404)
      expect(await page.content()).not.toContain('SECRET')
    }
  })

  test('the page itself saves', async ({ page }) => {
    await page.goto(`http://localhost:${SERVE}/`)
    await expect(page.locator('mini-editor .pill')).toBeAttached()
    await page.evaluate(() => (window as any).__MINI_EDITOR__.set('page.bg', '#dfe9f5'))
    const [res] = await page.evaluate(() => (window as any).__MINI_EDITOR__.save())
    expect(res).toMatchObject({ ok: true, file: 'index.html' })
    expect(fs.readFileSync(PAGE, 'utf8')).toBe(HTML.replace("'#f4f1ea'", "'#dfe9f5'"))
  })
})
