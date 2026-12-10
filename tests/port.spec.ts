// Another app holds the sidecar port: the sidecar takes the next free one, the client finds it by root,
// and Save still writes the exact bytes. Covers the r1 defect where the toast showed a raw JSON exception.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { ROOT, start, waitFor, type Proc } from './helpers'

const APP = path.join(ROOT, 'examples/next')
const CARD = path.join(APP, 'app/card.tsx')
const PORT = 47011
const TAKEN = 47297 // a stand-in for another dev server on the configured port
const URL = `http://localhost:${PORT}/`

test.describe.configure({ mode: 'serial' })

const original = fs.readFileSync(CARD, 'utf8')
let server: Proc
let other: http.Server
let otherHits = 0

test.beforeAll(async () => {
  other = http.createServer((_req, res) => {
    otherHits++
    res.statusCode = 404
    res.end('Cannot GET')
  })
  await new Promise<void>((resolve) => other.listen(TAKEN, resolve))
  fs.rmSync(path.join(APP, '.next/dev'), { recursive: true, force: true })
  server = start('pnpm', ['exec', 'next', 'dev', '--port', String(PORT)], { cwd: APP, env: { MINI_EDITOR_PORT: String(TAKEN) } })
  await waitFor(URL, 120_000, server)
})

test.afterAll(async () => {
  await server?.stop()
  other?.close()
  fs.writeFileSync(CARD, original)
})

test('next dev: Save writes exact bytes when the sidecar port belongs to another app', async ({ page }) => {
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(URL)
  await expect(page.locator('mini-editor .pill')).toBeVisible()
  await expect.poll(() => server.log()).toContain(`port ${TAKEN} is taken, using ${TAKEN + 1}`)
  const ping = await (await fetch(`http://127.0.0.1:${TAKEN + 1}/__mini-editor/ping`)).json()
  expect(ping).toMatchObject({ mini: true, id: expect.stringMatching(/^[0-9a-f]{12}$/) })
  expect(JSON.stringify(ping)).not.toContain(APP)

  // The client was told the configured port; it has to find the real one.
  expect(await page.evaluate(() => (window as any).__MINI_EDITOR__.endpoint)).toBe(`http://localhost:${TAKEN}/__mini-editor`)
  await page.evaluate(() => (window as any).__MINI_EDITOR__.set('card.radius', 20))
  await page.locator('mini-editor .pill').click()
  await page.locator('mini-editor .foot .btn:not(.ghost)').click()
  await expect.poll(() => fs.readFileSync(CARD, 'utf8'), { timeout: 10_000 }).not.toBe(original)
  expect(fs.readFileSync(CARD, 'utf8')).toBe(original.replace("tune('card.radius', 12,", "tune('card.radius', 20,"))
  await expect.poll(() => page.evaluate(() => (window as any).__MINI_EDITOR__.dirty().length)).toBe(0)
  expect(otherHits).toBeGreaterThan(0)
  await expect(page.locator('mini-editor .err')).toHaveCount(0)

  // The browser logs the blocked request to the other app; nothing else may fail.
  const real = errors.filter((e) => !/Failed to load resource|CORS policy|net::ERR/.test(e))
  expect(real).toEqual([])
})

test('the toast names the port instead of a JSON exception when no sidecar answers', async ({ page }) => {
  fs.writeFileSync(CARD, original)
  // Same page, but the client is pointed at the other app with a root id no sidecar serves.
  await page.goto(URL, { timeout: 60_000 })
  await expect(page.locator('mini-editor .pill')).toBeVisible()
  await page.evaluate(() => {
    ;(globalThis as any).__MINI_EDITOR_ROOT_ID__ = 'not-this-app'
    ;(window as any).__MINI_EDITOR__.set('card.radius', 28)
  })
  await page.locator('mini-editor .pill').click({ timeout: 10_000 })
  await page.locator('mini-editor .foot .btn:not(.ghost)').click({ timeout: 10_000 })
  const err = page.locator('mini-editor .err')
  await expect(err).toContainText(`Port ${TAKEN} belongs to another app. Set MINI_EDITOR_PORT.`)
  await expect(err).not.toContainText('JSON')
  expect(fs.readFileSync(CARD, 'utf8')).toBe(original)
})
