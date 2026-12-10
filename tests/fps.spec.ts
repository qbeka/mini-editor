// Frame timing on the real demo (64 textured cards in WebGL plus the overlay): measure rAF
// intervals while the panel springs open and while a path anchor is dragged live in the scene,
// first with the panel open, then in scene mode with the ground grid and the posters dimmed.
import { test, expect, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, start, waitFor, type Proc } from './helpers'

// ?tour=0: the page stays closed so the panel spring itself is measured
const URL = 'http://localhost:5173/?tour=0'
let server: Proc | undefined

test.use({ viewport: { width: 1440, height: 900 }, launchOptions: { executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--use-angle=metal', '--enable-gpu-rasterization'] } })
test.beforeAll(async () => {
  try {
    await fetch(URL)
  } catch {
    server = start('npx', ['vite'], { cwd: path.join(ROOT, 'demo') })
    await waitFor(URL, 60_000, server)
  }
})
test.afterAll(async () => server?.stop())

async function record(page: Page, fn: () => Promise<void>) {
  await page.evaluate(() => {
    const w = window as any
    w.__f = []
    let last = performance.now()
    const tick = (t: number) => {
      if (!w.__f) return
      w.__f.push(t - last)
      last = t
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  await fn()
  const f: number[] = await page.evaluate(() => {
    const w = window as any
    const f = w.__f.slice(2)
    w.__f = null
    return f
  })
  const s = [...f].sort((a, b) => a - b)
  const avg = f.reduce((a, b) => a + b, 0) / f.length
  return { frames: f.length, avgMs: +avg.toFixed(2), p95Ms: +s[Math.floor(s.length * 0.95)].toFixed(2), maxMs: +s[s.length - 1].toFixed(2), fps: +(1000 / avg).toFixed(1), over20ms: f.filter((x) => x > 20).length }
}

test('60fps: panel spring and live path drag over the WebGL carousel', async ({ page }) => {
  await page.goto(URL)
  await page.evaluate(() => sessionStorage.clear())
  await page.reload()
  await page.waitForTimeout(1200)
  const open = await record(page, async () => {
    await page.locator('.pill').click()
    await page.waitForTimeout(400)
  })
  await page.locator('[data-id="carousel.path"] .rowhead').click()
  await page.waitForTimeout(500)
  // the anchors are drawn in the scene itself: drag anchor 3 there with the panel open
  const pts: number[][] = await page.evaluate(() => (window as any).__MINI_EDITOR__.entries.get('carousel.path').value.map((p: number[]) => p.slice()))
  const [x, y] = await page.evaluate((p) => (window as any).__demoProject(p), pts[3].slice(0, 3))
  const before = JSON.stringify(pts)
  const drag = await record(page, async () => {
    await page.mouse.move(x, y)
    await page.mouse.down()
    for (let i = 0; i < 120; i++) await page.mouse.move(x + Math.sin(i / 12) * 40, y + Math.cos(i / 15) * 20)
    await page.mouse.up()
  })
  const after = await page.evaluate(() => JSON.stringify((window as any).__MINI_EDITOR__.entries.get('carousel.path').value))
  expect(after).not.toBe(before)
  // the same drag in the live scene, panel stepped aside, cards flowing
  await page.locator('[data-id="carousel.path"] button[aria-label="Edit in scene"]').click()
  await page.waitForTimeout(400)
  const a4: number[] = await page.evaluate(() => (window as any).__MINI_EDITOR__.entries.get('carousel.path').value[4].slice(0, 3))
  const [sx, sy] = await page.evaluate((p) => (window as any).__demoProject(p), a4)
  const sceneBefore = await page.evaluate(() => JSON.stringify((window as any).__MINI_EDITOR__.entries.get('carousel.path').value))
  const scene = await record(page, async () => {
    await page.mouse.move(sx, sy)
    await page.mouse.down()
    for (let i = 0; i < 120; i++) await page.mouse.move(sx + Math.sin(i / 12) * 40, sy + Math.cos(i / 15) * 20)
    await page.mouse.up()
  })
  expect(await page.evaluate(() => JSON.stringify((window as any).__MINI_EDITOR__.entries.get('carousel.path').value))).not.toBe(sceneBefore)
  const result = { panelOpen: open, pathDrag: drag, sceneDrag: scene, gpu: 'Chrome, --use-angle=metal, 1440x900' }
  console.log('fps', JSON.stringify(result))
  fs.mkdirSync(path.join(ROOT, '.bench'), { recursive: true })
  fs.writeFileSync(path.join(ROOT, '.bench/fps.json'), JSON.stringify(result, null, 2))
  expect(drag.fps).toBeGreaterThan(55)
  expect(scene.fps).toBeGreaterThan(55)
  expect(open.fps).toBeGreaterThan(55)
})
