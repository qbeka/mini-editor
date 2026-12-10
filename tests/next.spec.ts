// Next.js 16 adapter, end to end: next dev (Turbopack and webpack) and next build.
import fs from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { lanIp, ROOT, run, scan, start, tcpOpen, waitFor, walk, type Proc } from './helpers'

const APP = path.join(ROOT, 'examples/next')
const CARD = path.join(APP, 'app/card.tsx')
const PORT = 47010
const SIDECAR = '47299' // 5199 can be taken by other local servers
const URL = `http://localhost:${PORT}/`

test.describe.configure({ mode: 'serial' })

const original = fs.readFileSync(CARD, 'utf8')
test.afterEach(() => fs.writeFileSync(CARD, original))

const entries = (page: Page) =>
  page.evaluate(() => {
    const s = (window as any).__MINI_EDITOR__
    return s.order.map((id: string) => ({ id, loc: s.entries.get(id).loc, kind: s.entries.get(id).kind }))
  })

for (const bundler of ['turbopack', 'webpack'] as const) {
  test.describe(`next dev (${bundler})`, () => {
    let server: Proc
    test.beforeAll(async () => {
      fs.rmSync(path.join(APP, '.next/dev'), { recursive: true, force: true })
      const args = ['exec', 'next', 'dev', '--port', String(PORT), ...(bundler === 'webpack' ? ['--webpack'] : [])]
      server = start('pnpm', args, { cwd: APP, env: { MINI_EDITOR_PORT: SIDECAR } })
      await waitFor(URL, 120_000, server)
      await waitFor(`http://127.0.0.1:${SIDECAR}/__mini-editor/ping`, 10_000, server)
    })
    test.afterAll(async () => {
      await server?.stop()
      fs.writeFileSync(CARD, original)
    })

    test('the sidecar answers the app on its port only (PORT from next dev)', async () => {
      const ping = (origin: string) => fetch(`http://127.0.0.1:${SIDECAR}/__mini-editor/ping`, { headers: { origin } }).then(async (r) => ({ status: r.status, body: await r.json() }))
      const app = await ping(`http://localhost:${PORT}`)
      expect(app.status).toBe(200)
      expect(app.body.token).toBeTruthy()
      const other = await ping(`http://localhost:${PORT + 1}`)
      expect(other.status).toBe(403)
      expect(other.body.token).toBeUndefined()
    })

    test('overlay mounts, hints and hook work, Save rewrites the file', async ({ page }) => {
      const errors: string[] = []
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
      page.on('pageerror', (e) => errors.push(e.message))
      await page.goto(URL)
      await expect(page.locator('h1')).toHaveText('Card')

      // Overlay: a <mini-editor> host with a shadow root and the pill.
      await expect(page.locator('mini-editor .pill')).toBeVisible()
      expect(await page.evaluate(() => !!document.querySelector('mini-editor')?.shadowRoot)).toBe(true)

      // Registry with call-site hints from the loader.
      expect(await entries(page)).toEqual([
        { id: 'card.spring', loc: 'app/card.tsx:8', kind: 'spring' },
        { id: 'card.ease', loc: 'app/card.tsx:9', kind: 'bezier' },
        { id: 'card.radius', loc: 'app/card.tsx:10', kind: 'number' },
        { id: 'card.tint', loc: 'app/card.tsx:11', kind: 'color' },
      ])
      expect(await page.evaluate(() => (window as any).__MINI_EDITOR__.endpoint)).toBe(`http://localhost:${SIDECAR}/__mini-editor`)

      // The sidecar is on loopback only, and the page never sees the project path.
      const lan = lanIp()
      if (lan) expect(await tcpOpen(lan, Number(SIDECAR))).toBe(false)
      expect(await page.evaluate(() => (globalThis as any).__MINI_EDITOR_ROOT__)).toBeUndefined()
      expect(await page.evaluate(() => (globalThis as any).__MINI_EDITOR_ROOT_ID__)).toMatch(/^[0-9a-f]{12}$/)

      // The hook rewrite: set() re-renders the component.
      const card = page.getByTestId('card')
      await expect(card).toHaveCSS('border-radius', '12px')
      await page.evaluate(() => (window as any).__MINI_EDITOR__.set('card.radius', 24))
      await expect(card).toHaveCSS('border-radius', '24px')
      await page.evaluate(() => (window as any).__MINI_EDITOR__.set('card.tint', '#e8eef7'))
      await expect(card).toHaveCSS('background-color', 'rgb(232, 238, 247)')
      await page.evaluate(() => (window as any).__MINI_EDITOR__.set('card.spring', { type: 'spring', stiffness: 420, damping: 26, mass: 1 }))
      await page.evaluate(() => (window as any).__MINI_EDITOR__.set('card.ease', [0.2, 0.8, 0.2, 1]))

      // Save through the UI: open the pill, click Save.
      await page.locator('mini-editor .pill').click()
      const save = page.locator('mini-editor .foot .btn:not(.ghost)')
      await expect(save).toBeEnabled()
      await save.click()
      await expect.poll(() => fs.readFileSync(CARD, 'utf8'), { timeout: 10_000 }).not.toBe(original)
      await expect.poll(() => page.evaluate(() => (window as any).__MINI_EDITOR__.dirty().length)).toBe(0)

      const expected = original
        .replace("spring({ stiffness: 300, damping: 30 })", 'spring({ stiffness: 420, damping: 26 })')
        .replace('bezier(0.16, 1, 0.3, 1)', 'bezier(0.2, 0.8, 0.2, 1)')
        .replace("tune('card.radius', 12,", "tune('card.radius', 24,")
        .replace("'#f4f1ea'", "'#e8eef7'")
      expect(fs.readFileSync(CARD, 'utf8')).toBe(expected)

      // After the save the page still renders the saved values (HMR picks up the new literals).
      await page.waitForTimeout(1500)
      await expect(card).toHaveCSS('border-radius', '24px')
      expect(errors).toEqual([])
    })
  })
}

for (const bundler of ['turbopack', 'webpack'] as const) {
  test(`next build (${bundler}) ships no editor code`, async () => {
    fs.rmSync(path.join(APP, '.next'), { recursive: true, force: true })
    const r = await run('pnpm', ['exec', 'next', 'build', ...(bundler === 'webpack' ? ['--webpack'] : [])], { cwd: APP })
    expect(r.code, r.out).toBe(0)
    const client = walk(path.join(APP, '.next/static')).filter((f) => f.endsWith('.js'))
    const server = walk(path.join(APP, '.next/server')).filter((f) => f.endsWith('.js'))
    const c = scan(client), s = scan(server)
    console.log(`[next ${bundler}] client: ${c.files} js files, ${c.bytes} B (${c.gzip} B gzip), editor markers: ${c.hits.length}; server: ${s.files} files, markers: ${s.hits.length}`)
    expect(c.hits).toEqual([])
    expect(s.hits).toEqual([])
    // The tuned literals are inlined: the page chunk carries the values, not tune().
    const all = client.map((f) => fs.readFileSync(f, 'utf8')).join('\n')
    expect(all).toContain('#f4f1ea')
    expect(all).not.toMatch(/\btune\(\s*["']card\./)
    test.info().annotations.push({ type: 'size', description: `${bundler}: ${c.bytes} B client JS, ${c.gzip} B gzip` })
  })
}
