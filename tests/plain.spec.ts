// End to end on a plain HTML page through `mini-editor serve`: the 2D path is drawn on its element;
// drag an anchor or a tangent handle there, Save, and check the inline <script> changed exactly.
import { test, expect } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, start, waitFor, type Proc } from './helpers'

const DIR = path.join(ROOT, 'examples/plain')
const FILE = path.join(DIR, 'index.html')
const PORT = 47191
const URL = `http://localhost:${PORT}/`

let server: Proc
let original = ''

test.beforeAll(async () => {
  original = fs.readFileSync(FILE, 'utf8')
  server = start('node', [path.join(ROOT, 'packages/mini-editor/dist/cli.js'), 'serve', '.', '--port', String(PORT)], { cwd: DIR })
  await waitFor(URL, 20_000, server)
})
test.afterAll(async () => {
  fs.writeFileSync(FILE, original)
  await server?.stop()
})

const route = (page: any) => page.evaluate(() => (window as any).__MINI_EDITOR__.entries.get('plain.route').value.map((p: number[]) => p.slice())) as Promise<number[][]>

test('path: drawn on its element; drag an anchor there, save into the inline script', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.goto(URL)
  await page.locator('.pill').click()
  await page.locator('[data-id="plain.route"] .rowhead').click()
  const dot = page.locator('[data-anchor="2"]')
  await expect(dot).toBeVisible()
  // the anchor sits on the hero at its own pixel coordinates
  const hero = (await page.locator('#hero').boundingBox())!
  const pts = await route(page)
  const b = (await dot.boundingBox())!
  expect(Math.abs(b.x + b.width / 2 - (hero.x + pts[2][0]))).toBeLessThan(1.5)
  expect(Math.abs(b.y + b.height / 2 - (hero.y + pts[2][1]))).toBeLessThan(1.5)
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width / 2 + 30, b.y + b.height / 2 - 24, { steps: 12 })
  await page.mouse.up()
  const next = await route(page)
  expect(next[2]).toEqual([pts[2][0] + 30, pts[2][1] - 24])
  expect(next[0]).toEqual(pts[0])
  await page.keyboard.press('Meta+s')
  await expect(page.locator('.strip, .diff').first()).toBeVisible()
  const expected = original.replace(`[${pts[2][0]}, ${pts[2][1]}]`, `[${next[2][0]}, ${next[2][1]}]`)
  expect(expected).not.toBe(original)
  expect(fs.readFileSync(FILE, 'utf8')).toBe(expected)
  expect(errors).toEqual([])
  fs.writeFileSync(FILE, original)
})

test('path: drag a tangent handle on the element, save writes [x, y, hx, hy]', async ({ page }) => {
  await page.goto(URL)
  await page.locator('.pill').click()
  await page.locator('[data-id="plain.route"] .rowhead').click()
  await page.locator('[data-anchor="1"]').click()
  await page.waitForTimeout(150) // the overlay re-renders on the next frame
  const pts = await route(page)
  const h = (await page.locator('[data-handle="1"]').boundingBox())!
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2)
  await page.mouse.down()
  await page.mouse.move(h.x + h.width / 2 + 40, h.y + h.height / 2 + 10, { steps: 10 })
  await page.mouse.up()
  const next = await route(page)
  expect(next[1].length).toBe(4)
  expect(next[1].slice(0, 2)).toEqual(pts[1])
  await page.keyboard.press('Meta+s')
  await expect(page.locator('.strip, .diff').first()).toBeVisible()
  expect(fs.readFileSync(FILE, 'utf8')).toBe(original.replace(`[${pts[1][0]}, ${pts[1][1]}]`, `[${next[1].join(', ')}]`))
  // double-click the handle: back to an automatic tangent
  await page.locator('[data-handle="1"]').dblclick()
  expect((await route(page))[1]).toEqual(pts[1])
  fs.writeFileSync(FILE, original)
})

test('path: no duplicate mini view in the panel, and an open path end has one handle', async ({ page }) => {
  await page.goto(URL)
  await page.locator('.pill').click()
  await page.locator('[data-id="plain.route"] .rowhead').click()
  await expect(page.locator('[data-anchor="0"]')).toBeVisible()
  await expect(page.locator('[data-id="plain.route"] canvas')).toHaveCount(0)
  await expect(page.locator('[data-id="plain.route"] [data-point]')).toHaveCount((await route(page)).length)
  await page.locator('[data-id="plain.route"] [data-point="0"]').click()
  await page.waitForTimeout(150)
  await expect(page.locator('[data-handle]')).toHaveCount(1)
  await expect(page.locator('[data-handle="1"]')).toHaveCount(1)
  const n = (await route(page)).length
  await page.locator(`[data-id="plain.route"] [data-point="${n - 1}"]`).click()
  await page.waitForTimeout(150)
  await expect(page.locator('[data-handle]')).toHaveCount(1)
  await expect(page.locator('[data-handle="-1"]')).toHaveCount(1)
  await page.locator('[data-id="plain.route"] [data-point="1"]').click()
  await page.waitForTimeout(150)
  await expect(page.locator('[data-handle]')).toHaveCount(2)
})
