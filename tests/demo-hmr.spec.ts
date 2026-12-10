// The demo survives a hand edit of tuned.ts (the workflow AGENTS.md describes): HMR adopts the new
// literal, the page stays responsive, and React never sees a second root on the same container.
import { test, expect } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, start, waitFor, type Proc } from './helpers'

const FILE = path.join(ROOT, 'demo/src/tuned.ts')
const BASE = 'http://localhost:5173'
let server: Proc | undefined
let original = ''

test.use({ viewport: { width: 1280, height: 800 }, launchOptions: { executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--use-angle=metal'] } })
test.beforeAll(async () => {
  original = fs.readFileSync(FILE, 'utf8')
  try {
    await fetch(BASE + '/')
  } catch {
    server = start('npx', ['vite'], { cwd: path.join(ROOT, 'demo') })
    await waitFor(BASE + '/', 60_000, server)
  }
})
test.afterEach(() => fs.writeFileSync(FILE, original))
test.afterAll(async () => {
  fs.writeFileSync(FILE, original)
  await server?.stop()
})

for (const page_ of ['/', '/demo/']) {
  test(`hand edit of tuned.ts is adopted without a freeze on ${page_}`, async ({ page }) => {
    const errors: string[] = []
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(BASE + page_)
    await page.waitForFunction(() => (window as any).__MINI_EDITOR__?.entries.has('carousel.speed'))
    await page.waitForTimeout(800)
    expect(original).toContain(`tune('carousel.speed', 0.015,`)
    fs.writeFileSync(FILE, original.replace(`tune('carousel.speed', 0.015,`, `tune('carousel.speed', 0.021,`))
    await page.waitForFunction(() => (window as any).__MINI_EDITOR__.entries.get('carousel.speed').value === 0.021, null, { timeout: 5000 })
    // the main thread answers quickly and frames keep coming
    const t0 = Date.now()
    const frames = await page.evaluate(() => new Promise<number>((r) => { let n = 0; const f = () => (++n < 30 ? requestAnimationFrame(f) : r(n)); requestAnimationFrame(f) }))
    expect(frames).toBe(30)
    expect(Date.now() - t0).toBeLessThan(2000)
    expect(await page.locator('#root canvas').count()).toBeGreaterThan(0)
    expect(errors.filter((e) => /createRoot|already been passed/.test(e))).toEqual([])
    expect(errors).toEqual([])
  })
}

test('the /demo/ code card never wraps a line mid-tuple', async ({ page }) => {
  await page.goto(BASE + '/demo/')
  await page.locator('.code .cl').first().waitFor()
  const hs = await page.locator('.code .cl').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))
  expect(hs.length).toBeGreaterThan(10)
  expect(Math.max(...hs)).toBeLessThanOrEqual(15)
})
