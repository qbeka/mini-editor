// The React Native path without a device: the native runtime runs in Node, the remote panel runs in
// Chrome, the sidecar relays between them and writes saves to disk.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { expect, test } from '@playwright/test'
import { ROOT } from './helpers'

const DIST = path.join(ROOT, 'packages/mini-editor/dist')
const PORT = 47298
const PANEL = `http://localhost:${PORT}/`
const WORK = path.join(ROOT, 'test-results/expo-remote-root')
const APP = path.join(WORK, 'App.tsx')
const SOURCE = fs.readFileSync(path.join(ROOT, 'examples/expo/App.tsx'), 'utf8')

test.describe.configure({ mode: 'serial' })

let sidecar: { close: () => void }
let app: ChildProcessWithoutNullStreams
const events: any[] = []

test.beforeAll(async () => {
  fs.rmSync(WORK, { recursive: true, force: true })
  fs.mkdirSync(WORK, { recursive: true })
  fs.writeFileSync(APP, SOURCE)
  const { startSidecar } = await import(path.join(DIST, 'sidecar.js'))
  sidecar = await startSidecar({ root: WORK, port: PORT, strictPort: true, quiet: true })
  app = spawn(process.execPath, [path.join(ROOT, 'tests/fixtures/native-app.mjs'), path.join(DIST, 'native.js'), `http://localhost:${PORT}/__mini-editor`])
  readline.createInterface({ input: app.stdout }).on('line', (l) => events.push(JSON.parse(l)))
  let err = ''
  app.stderr.on('data', (d) => (err += d))
  await expect.poll(() => events.some((e) => e.t === 'ready') || err, { timeout: 10_000 }).toBe(true)
})

test.afterAll(() => {
  app?.kill()
  sidecar?.close()
})

const dump = async () => {
  const n = events.length
  app.stdin.write('dump\n')
  await expect.poll(() => events.slice(n).some((e) => e.t === 'dump')).toBe(true)
  return events.slice(n).find((e) => e.t === 'dump').entries
}

test('panel mirrors the device, edits stream back, Save writes the file', async ({ page }) => {
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(PANEL)

  // The panel shows the device's entries.
  await expect.poll(() => page.evaluate(() => (window as any).__MINI_EDITOR__.order), { timeout: 10_000 }).toEqual(['card.spring', 'card.radius', 'card.tint'])
  await expect(page.locator('mini-editor .pill')).toBeAttached()
  await expect(page.locator('#empty')).toHaveCount(0)
  const panel = await page.evaluate(() => {
    const s = (window as any).__MINI_EDITOR__
    return s.order.map((id: string) => ({ id, kind: s.entries.get(id).kind, loc: s.entries.get(id).loc }))
  })
  expect(panel).toEqual([
    { id: 'card.spring', kind: 'spring', loc: 'App.tsx:7' },
    { id: 'card.radius', kind: 'number', loc: 'App.tsx:8' },
    { id: 'card.tint', kind: 'color', loc: 'App.tsx:9' },
  ])

  // An edit in the panel reaches the device.
  await page.evaluate(() => (window as any).__MINI_EDITOR__.set('card.radius', 20))
  await expect.poll(() => events.find((e) => e.t === 'change' && e.id === 'card.radius')?.value).toBe(20)
  await page.evaluate(() => (window as any).__MINI_EDITOR__.set('card.spring', { type: 'spring', stiffness: 180, damping: 14, mass: 1 }))
  await expect.poll(() => events.find((e) => e.t === 'change' && e.id === 'card.spring')?.value).toEqual({ type: 'spring', stiffness: 180, damping: 14, mass: 1 })
  await page.evaluate(() => (window as any).__MINI_EDITOR__.set('card.tint', '#dfe9f5'))
  await expect.poll(() => events.find((e) => e.t === 'change' && e.id === 'card.tint')?.value).toBe('#dfe9f5')
  const live = await dump()
  expect(live['card.radius'].value).toBe(20)
  expect(live['card.radius'].saved).toBe(12)

  // Save from the panel UI writes the source and tells the device what is saved now.
  if (!(await page.locator('mini-editor .foot').isVisible())) await page.locator('mini-editor .pill').click()
  await page.locator('mini-editor .foot .btn:not(.ghost)').click()
  await expect.poll(() => fs.readFileSync(APP, 'utf8'), { timeout: 10_000 }).not.toBe(SOURCE)
  await expect.poll(() => page.evaluate(() => (window as any).__MINI_EDITOR__.dirty().length)).toBe(0)
  expect(fs.readFileSync(APP, 'utf8')).toBe(
    SOURCE.replace('spring({ stiffness: 300, damping: 30 })', 'spring({ stiffness: 180, damping: 14 })')
      .replace("tune('card.radius', 12,", "tune('card.radius', 20,")
      .replace("'#f4f1ea'", "'#dfe9f5'"),
  )
  await expect.poll(async () => (await dump())['card.radius'].saved).toBe(20)

  // A change made on the device shows up in the panel.
  app.stdin.write('set card.radius 8\n')
  await expect.poll(() => page.evaluate(() => (window as any).__MINI_EDITOR__.entries.get('card.radius').value)).toBe(8)
  expect(errors).toEqual([])
})
