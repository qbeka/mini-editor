// The demo film (?film=1): a deterministic run at 1920x1080 that sets window.__filmDone at 15 s.
// Frame 0 is the hero, the scene edit (anchors and a tangent handle) is the bulk, Save rolls into the
// strip, and a 2.5 s before/after split that keeps moving closes it.
import { test, expect } from '@playwright/test'
import path from 'node:path'
import { PNG } from 'pngjs'
import { ROOT, start, waitFor, type Proc } from './helpers'

const URL = 'http://localhost:5173/demo/?film=1'
let server: Proc | undefined

test.use({ viewport: { width: 1920, height: 1080 }, launchOptions: { executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--use-angle=metal'] } })

test.beforeAll(async () => {
  try {
    await fetch('http://localhost:5173/')
  } catch {
    server = start('npx', ['vite'], { cwd: path.join(ROOT, 'demo') })
    await waitFor('http://localhost:5173/', 60_000, server)
  }
})
test.afterAll(async () => server?.stop())

function diff(a: Buffer, b: Buffer) {
  const x = PNG.sync.read(a), y = PNG.sync.read(b)
  let n = 0
  for (let i = 0; i < x.data.length; i += 4) if (Math.abs(x.data[i] - y.data[i]) + Math.abs(x.data[i + 1] - y.data[i + 1]) + Math.abs(x.data[i + 2] - y.data[i + 2]) > 30) n++
  return n / (x.width * x.height)
}

function inkShare(buf: Buffer) {
  // share of pixels that differ clearly from the paper background
  const x = PNG.sync.read(buf)
  let n = 0
  for (let i = 0; i < x.data.length; i += 16) if (Math.abs(x.data[i] - 246) + Math.abs(x.data[i + 1] - 245) + Math.abs(x.data[i + 2] - 241) > 60) n++
  return n / (x.data.length / 16)
}

const filmT = (page: any) => page.evaluate(() => (window as any).__filmT ?? 0) as Promise<number>

test('film: hero on frame 0, 6 s or more of scene edit, the saved source as an end card, a split of 2.5 s that keeps moving, done at 15 s', async ({ page }) => {
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(URL)
  // the clock waits for the first drawn frame: frame 0 is already the posters, never a blank page
  await page.waitForFunction(() => (window as any).__filmReady === true, null, { polling: 'raf' })
  expect(await filmT(page)).toBeLessThan(200)
  expect(inkShare(await page.screenshot())).toBeGreaterThan(0.04)
  const t0 = Date.now()
  // scene edit: from entering the scene to Done
  await expect(page.locator('.scenebar')).toBeVisible({ timeout: 6000 })
  const sceneIn = await filmT(page)
  await page.waitForFunction(() => (window as any).__MINI_EDITOR__.entries.get('carousel.path').value.some((p: number[]) => p.length === 6), null, { timeout: 12000 })
  await expect(page.locator('.source')).toBeVisible({ timeout: 12000 })
  // the end card is real source: one unwrapped row per point, every number whole, no flattened-newline artefacts
  const rows = await page.locator('.source .sl').evaluateAll((els) => els.map((e) => ({ text: e.textContent ?? '', h: e.getBoundingClientRect().height })))
  expect(rows.length).toBe(8)
  expect(rows[0].text).toBe(`path: tune('carousel.path', path([`)
  for (const r of rows) expect(r.h).toBeLessThan(40)
  expect(rows.slice(1, 7).every((r) => /^  \[-?\d[\d., -]*\],$/.test(r.text))).toBe(true)
  expect(rows.map((r) => r.text).join('\n')).not.toMatch(/\[ \[|, \]|…/)
  expect(await page.locator('.source').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await expect(page.locator('.scenebar')).toHaveCount(0, { timeout: 6000 })
  const sceneOut = await filmT(page)
  expect(sceneOut - sceneIn).toBeGreaterThan(6000)
  // the cut to the split, which keeps moving and lasts about 2.5 s
  await expect(page.locator('.film.cut')).toBeVisible({ timeout: 8000 })
  const cutAt = await filmT(page)
  await page.waitForTimeout(400)
  const a = await page.screenshot()
  await page.waitForTimeout(700)
  const b = await page.screenshot()
  expect(diff(a, b)).toBeGreaterThan(0.01)
  await page.waitForFunction(() => (window as any).__filmDone === true, null, { timeout: 30000 })
  expect(15000 - cutAt).toBeLessThan(2700)
  const ms = Date.now() - t0
  expect(ms).toBeGreaterThan(13000)
  expect(ms).toBeLessThan(19000)
  expect(errors).toEqual([])
})
