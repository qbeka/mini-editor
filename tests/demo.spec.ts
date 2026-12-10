// `init --demo` in a Next app and on a plain page, in a real browser: the badge renders, the panel opens on
// its spring row, a Save writes the demo file, and clean takes the demo out again.
import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { ROOT, run, start, waitFor, type Proc } from './helpers'

const CLI = path.join(ROOT, 'packages/mini-editor/dist/cli.js')
const WORK = path.join(ROOT, 'test-results/demo-work')

test.describe.configure({ mode: 'serial' })

function copy(from: string, to: string, skip: string[]) {
  fs.mkdirSync(to, { recursive: true })
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (skip.includes(e.name)) continue
    const a = path.join(from, e.name), b = path.join(to, e.name)
    if (e.isDirectory()) copy(a, b, skip)
    else fs.copyFileSync(a, b)
  }
}

async function opensOnDemo(page: import('@playwright/test').Page, url: string) {
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(url, { timeout: 120_000 })
  await expect(page.locator('#mini-editor-demo, button:has-text("Tune me")').first()).toBeVisible()
  await expect(page.locator('mini-editor .panel')).toHaveAttribute('data-open', 'true')
  await expect(page.locator('mini-editor .row[data-id="demo.spring"]')).toHaveAttribute('data-open', 'true')
  await page.evaluate(() => (window as any).__MINI_EDITOR__.set('demo.radius', 6))
  await expect(page.getByText('Tune me')).toHaveCSS('border-radius', '6px')
  await page.locator('mini-editor .foot .btn:not(.ghost)').click({ timeout: 10_000 })
  return errors
}

test.describe('next', () => {
  const APP = path.join(WORK, 'next')
  let server: Proc | undefined
  let layout = ''
  test.beforeAll(async () => {
    fs.rmSync(APP, { recursive: true, force: true })
    copy(path.join(ROOT, 'examples/next'), APP, ['node_modules', '.next', 'tsconfig.tsbuildinfo'])
    fs.symlinkSync(path.join(ROOT, 'examples/next/node_modules'), path.join(APP, 'node_modules'))
    layout = fs.readFileSync(path.join(APP, 'app/layout.tsx'), 'utf8')
    const r = await run('node', [CLI, 'init', '--demo', '--no-install'], { cwd: APP })
    expect(r.code, r.out).toBe(0)
    expect(r.out).toContain('app/mini-editor-demo.tsx  demo badge')
  })
  test.afterAll(async () => {
    await server?.stop()
    fs.rmSync(APP, { recursive: true, force: true })
  })

  test('the badge renders, the panel opens on it, Save writes the demo file', async ({ page }) => {
    server = start('pnpm', ['exec', 'next', 'dev', '--port', '47012'], { cwd: APP, env: { MINI_EDITOR_PORT: '47013' } })
    await waitFor('http://localhost:47012/', 120_000, server)
    const errors = await opensOnDemo(page, 'http://localhost:47012/')
    await expect.poll(() => fs.readFileSync(path.join(APP, 'app/mini-editor-demo.tsx'), 'utf8'), { timeout: 10_000 }).toContain(`tune('demo.radius', 6, { min: 0, max: 28 })`)
    expect(errors).toEqual([])
    await server.stop()
    server = undefined

    const r = await run('node', [CLI, 'clean', '--no-install'], { cwd: APP })
    expect(r.code, r.out).toBe(0)
    expect(fs.readFileSync(path.join(APP, 'app/layout.tsx'), 'utf8')).toBe(layout)
    expect(fs.existsSync(path.join(APP, 'app/mini-editor-demo.tsx'))).toBe(false)
  })
})

test.describe('plain', () => {
  const APP = path.join(WORK, 'plain')
  let server: Proc | undefined
  let html = ''
  test.beforeAll(async () => {
    fs.rmSync(APP, { recursive: true, force: true })
    fs.mkdirSync(APP, { recursive: true })
    html = `<!doctype html>\n<html>\n  <head><link rel="icon" href="data:,"></head>\n  <body>\n    <h1>Plain</h1>\n  </body>\n</html>\n`
    fs.writeFileSync(path.join(APP, 'index.html'), html)
    const r = await run('node', [CLI, 'init', '--demo', '--no-install'], { cwd: APP })
    expect(r.code, r.out).toBe(0)
  })
  test.afterAll(async () => {
    await server?.stop()
    fs.rmSync(APP, { recursive: true, force: true })
  })

  test('serve: the badge renders, the panel opens on it, Save writes the demo file; clean restores the page', async ({ page }) => {
    server = start('node', [CLI, 'serve', '.', '--port', '47014'], { cwd: APP })
    await waitFor('http://localhost:47014/', 20_000, server)
    const errors = await opensOnDemo(page, 'http://localhost:47014/')
    await expect.poll(() => fs.readFileSync(path.join(APP, 'mini-editor-demo.js'), 'utf8'), { timeout: 10_000 }).toContain(`tune('demo.radius', 6, { min: 0, max: 28 })`)
    expect(errors).toEqual([])
    await server.stop()
    server = undefined

    const r = await run('node', [CLI, 'clean', '--no-install'], { cwd: APP })
    expect(r.code, r.out).toBe(0)
    expect(fs.readFileSync(path.join(APP, 'index.html'), 'utf8')).toBe(html)
    expect(fs.readdirSync(APP).sort()).toEqual(['index.html'])
  })

})
