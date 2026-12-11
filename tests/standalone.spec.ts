// The script tag and bookmarklet run without a save server: the in-scene bar copies the prompt instead of saving,
// and at phone width the first-visit tour still lands on the card title and leaves pick mode.
import { test, expect } from '@playwright/test'
import path from 'node:path'
import { ROOT, start, waitFor, type Proc } from './helpers'

const URL = 'http://localhost:5173/'
let server: Proc | undefined

test.use({ viewport: { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] })
test.beforeAll(async () => {
  try {
    await fetch(URL)
  } catch {
    server = start('npx', ['vite'], { cwd: path.join(ROOT, 'demo') })
    await waitFor(URL, 60_000, server)
  }
})
test.afterAll(async () => server?.stop())

test('standalone: the scene bar says Copy and copies the prompt with the unsaved values', async ({ page }) => {
  const saves: string[] = []
  page.on('request', (r) => /save/i.test(r.url()) && saves.push(r.url()))
  await page.addInitScript(() => ((window as any).__MINI_EDITOR_STANDALONE__ = true))
  await page.goto(URL + '?tour=0')
  await page.locator('mini-editor .pill').click()
  await page.locator('[data-id="carousel.path"] .rowhead').click()
  await page.locator('[data-id="carousel.path"] button[aria-label="Edit in scene"]').click()
  const bar = page.locator('.scenebar')
  await expect(bar).toBeVisible()
  const main = bar.locator('.btn:not(.ghost)')
  await expect(main).toHaveText('Copy')
  await expect(main).toBeDisabled()
  await bar.locator('[aria-label="Add point"]').click()
  await expect(main).toBeEnabled()
  await main.click()
  await expect(main).toHaveText('Copied')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('carousel.path')
  expect(saves).toEqual([])
})

test('phone width: the tour ends on the card title and pick mode is off', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(URL)
  const pick = page.locator('mini-editor button[aria-label="Pick an element"]')
  await expect(pick).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 })
  await expect(pick).toHaveAttribute('aria-pressed', 'false', { timeout: 15_000 })
  const groups: string[] = await page.evaluate(() => {
    const s = (window as any).__MINI_EDITOR__
    return [...s.order].filter((i: string) => s.entries.get(i).pick).map((i: string) => s.entries.get(i).pick.group)
  })
  expect(groups.length).toBeGreaterThan(0)
  expect(groups.join(' ')).toMatch(/\bt\b/)
  // the panel is a compact sheet along the bottom
  const box = (await page.locator('mini-editor .panel').boundingBox())!
  expect(box.height).toBeLessThan(844 * 0.5)
})
