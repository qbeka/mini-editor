// Pick on Vite + React: click an element, tune a prop, Save writes the stylesheet rule; arrows walk to the
// parent and back; the copied prompt names the rule; production builds carry no source tags.
import { test, expect, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { EDITOR_MARKERS, ROOT, run, scan, start, waitFor, walk, type Proc } from './helpers'

const APP = path.join(ROOT, 'examples/vite-react')
const CSS = path.join(APP, 'src/style.css')
const PORT = 47197
const URL = `http://localhost:${PORT}/`

let server: Proc
let original = ''

test.use({ viewport: { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] })
test.beforeAll(async () => {
  original = fs.readFileSync(CSS, 'utf8')
  server = start('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: APP })
  await waitFor(URL, 60_000, server)
})
test.afterEach(() => fs.writeFileSync(CSS, original))
test.afterAll(async () => {
  fs.writeFileSync(CSS, original)
  await server?.stop()
})

async function pickMode(page: Page) {
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(URL)
  await expect(page.locator('mini-editor .pill')).toBeVisible()
  await page.keyboard.press('Alt+KeyP')
  await expect(page.locator('mini-editor button[aria-label="Pick an element"]')).toHaveAttribute('aria-pressed', 'true')
  return errors
}
const groups = (page: Page) => page.evaluate(() => [...new Set((window as any).__MINI_EDITOR__.order.filter((i: string) => (window as any).__MINI_EDITOR__.entries.get(i).pick).map((i: string) => (window as any).__MINI_EDITOR__.entries.get(i).pick.group))])

test('click a button, drag its padding, Save writes the .btn rule in style.css', async ({ page }) => {
  const errors = await pickMode(page)
  await expect(page.locator('main .btn')).toHaveAttribute('data-me-src', /^src\/App\.tsx:\d+:\d+$/)
  await page.locator('main .btn').click()
  await expect.poll(() => groups(page)).toEqual(['button.btn'])
  const bar = page.locator('mini-editor [data-id="button.btn.padding-inline"] .bar')
  await bar.focus()
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight')
  await expect(page.locator('main .btn')).toHaveCSS('padding-left', '20px')
  await page.keyboard.press('Meta+s')
  await expect.poll(() => fs.readFileSync(CSS, 'utf8'), { timeout: 10_000 }).toContain('.btn { height: 34px; padding: 0 20px;')
  await expect(page.locator('mini-editor .strip')).toContainText('padding')
  expect(errors).toEqual([])
})

test('ArrowUp boxes the parent, ArrowDown goes back, Enter picks', async ({ page }) => {
  const errors = await pickMode(page)
  const b = (await page.locator('main .btn').boundingBox())!
  await page.mouse.move(b.x + 5, b.y + 5)
  const tag = page.locator('mini-editor .picktag')
  await expect(tag).toContainText('button.btn')
  await page.keyboard.press('ArrowUp')
  await expect(tag).toContainText('div.row')
  await page.keyboard.press('ArrowUp')
  await expect(tag).toContainText('div.hero')
  await page.keyboard.press('ArrowDown')
  await expect(tag).toContainText('div.row')
  // a small move inside the boxed parent keeps it
  await page.mouse.move(b.x + 8, b.y + 6)
  await expect(tag).toContainText('div.row')
  await page.keyboard.press('Enter')
  await expect.poll(() => groups(page)).toEqual(['div.row'])
  await expect(page.locator('mini-editor [data-id="div.row.gap"]')).toBeVisible()
  expect(errors).toEqual([])
})

test('the copied prompt names the element, its rule and the exact values', async ({ page }) => {
  await pickMode(page)
  await page.locator('main .btn').click()
  await page.locator('mini-editor [data-id="button.btn.font-size"] .bar').focus()
  await page.keyboard.press('ArrowRight')
  await page.locator('mini-editor button[aria-label="Copy a prompt for your agent"]').click()
  const text = await page.evaluate(() => navigator.clipboard.readText())
  expect(text).toContain('button.btn "Press" (src/App.tsx:')
  expect(text).toContain('rule .btn in src/style.css')
  expect(text).toContain('font-size: 13px to 14px')
})

test('a production build carries no source tags or editor code', async () => {
  const out = path.join(ROOT, 'test-results/pick-build')
  const r = await run('npx', ['vite', 'build', '--outDir', out, '--emptyOutDir'], { cwd: APP })
  expect(r.code, r.out).toBe(0)
  const { files, hits } = scan(walk(out))
  expect(files).toBeGreaterThan(0)
  expect(hits, JSON.stringify(hits)).toEqual([])
  expect(EDITOR_MARKERS).toContain('data-me-src')
})

test('the shadow editor changes one layer of a picked shadow, and Save writes the whole shadow to the rule', async ({ page }) => {
  const errors = await pickMode(page)
  const h = (await page.locator('main .hero').boundingBox())!
  await page.mouse.click(h.x + 6, h.y + h.height - 6)
  const id = 'div.hero.box-shadow'
  await expect.poll(() => page.evaluate((id) => (window as any).__MINI_EDITOR__.entries.get(id)?.kind, id)).toBe('shadow')
  await page.locator(`mini-editor [data-id="${id}"] .rowhead`).click()
  await page.locator('mini-editor [data-layer="1"]').click()
  const blur = page.locator(`mini-editor [data-id="${id}"] .bar[aria-label="Blur"]`)
  await blur.focus()
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight')
  await expect(page.locator('main .hero')).toHaveCSS('box-shadow', 'rgba(20, 20, 20, 0.08) 0px 0px 0px 1px, rgba(0, 0, 0, 0.18) 0px 16px 44px -14px')
  await page.keyboard.press('Meta+s')
  await expect.poll(() => fs.readFileSync(CSS, 'utf8'), { timeout: 10_000 }).toContain('box-shadow: 0 0 0 1px rgba(20, 20, 20, 0.08), 0 16px 44px -14px rgba(0, 0, 0, 0.18);')
  expect(errors).toEqual([])
})
