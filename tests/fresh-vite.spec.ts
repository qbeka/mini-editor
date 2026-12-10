// A first run outside the repo: a fresh Vite + React app installs the packed tarball, runs `init --demo`,
// and loads the page with a cold dependency cache. Covers the r1 defects where the first load crashed
// React (a late re-optimize and reload) and where clean wrote `300ms 0.4,0,0.2,1` into CSS.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { ROOT, run, scan, start, waitFor, walk, type Proc } from './helpers'

const PKG = path.join(ROOT, 'packages/mini-editor')
const PORT = 47195
const PREVIEW = 47196
const URL = `http://localhost:${PORT}/`

test.describe.configure({ mode: 'serial' })

let dir = ''
let server: Proc | undefined

const files: Record<string, string> = {
  'index.html': `<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="UTF-8" />\n    <link rel="icon" href="data:," />\n    <title>fresh</title>\n  </head>\n  <body>\n    <div id="root"></div>\n    <script type="module" src="/src/main.tsx"></script>\n  </body>\n</html>\n`,
  'vite.config.ts': `import react from '@vitejs/plugin-react'\nimport { defineConfig } from 'vite'\n\n// https://vite.dev/config/\nexport default defineConfig({\n  plugins: [react()],\n})\n`,
  'src/main.tsx': `import { StrictMode } from 'react'\nimport { createRoot } from 'react-dom/client'\nimport App from './App.tsx'\n\ncreateRoot(document.getElementById('root')!).render(\n  <StrictMode>\n    <App />\n  </StrictMode>,\n)\n`,
  'src/App.tsx': [
    `import { useState } from 'react'`,
    `import { tune, bezier } from '@qbeka/mini-editor'`,
    ``,
    `function App() {`,
    `  const [count, setCount] = useState(0)`,
    `  const radius = tune('button.radius', 8)`,
    `  const ease = tune('button.ease', bezier(0.4, 0, 0.2, 1))`,
    `  return (`,
    `    <button className="counter" style={{ borderRadius: radius, transition: \`transform 300ms \${ease}\` }} onClick={() => setCount((c) => c + 1)}>`,
    `      Count is {count}`,
    `    </button>`,
    `  )`,
    `}`,
    ``,
    `export default App`,
    ``,
  ].join('\n'),
}
let original: Record<string, string> = {}

test.beforeAll(async () => {
  test.setTimeout(240_000)
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-editor-fresh-'))
  const tgz = execFileSync('pnpm', ['pack', '--pack-destination', dir], { cwd: PKG, encoding: 'utf8' }).trim().split('\n').pop()!
  const app = path.join(dir, 'app')
  for (const [f, s] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(app, f)), { recursive: true })
    fs.writeFileSync(path.join(app, f), s)
  }
  const pkg = {
    name: 'fresh',
    private: true,
    type: 'module',
    dependencies: { react: '^19.3.1', 'react-dom': '^19.3.1' },
    devDependencies: { '@qbeka/mini-editor': `file:${tgz}`, '@vitejs/plugin-react': '^6.3.0', vite: '^8.4.0' },
  }
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')
  const inst = await run('pnpm', ['install', '--prefer-offline', '--ignore-workspace'], { cwd: app })
  expect(inst.code, inst.out).toBe(0)
  dir = app
  original = Object.fromEntries(Object.keys(files).map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]))
  const init = await run('node', [path.join(dir, 'node_modules/@qbeka/mini-editor/dist/cli.js'), 'init', '--demo', '--no-install'], { cwd: dir })
  expect(init.code, init.out).toBe(0)
  expect(init.out).toContain('src/mini-editor-demo.ts')
})

test.afterAll(async () => {
  await server?.stop()
  if (dir) fs.rmSync(path.dirname(dir), { recursive: true, force: true })
})

const watch = (page: Page) => {
  const errors: string[] = []
  let loads = 0
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('load', () => loads++)
  return { errors, loads: () => loads }
}

test('cold cache: the first load has no errors and no optimize reload, the panel opens on the demo', async ({ page }) => {
  fs.rmSync(path.join(dir, 'node_modules/.vite'), { recursive: true, force: true })
  server = start(path.join(dir, 'node_modules/.bin/vite'), ['--port', String(PORT), '--strictPort'], { cwd: dir })
  await waitFor(URL, 60_000, server)
  const w = watch(page)
  const t0 = Date.now()
  await page.goto(URL)
  // The demo badge and the panel, open on its spring row.
  await expect(page.locator('#mini-editor-demo')).toBeVisible()
  await expect(page.locator('mini-editor .row[data-id="demo.spring"]')).toHaveAttribute('data-open', 'true')
  await expect(page.locator('mini-editor .panel')).toHaveAttribute('data-open', 'true')
  const firstPaint = Date.now() - t0
  // Give a late re-optimize time to show up.
  await page.waitForTimeout(3000)
  expect(server.log()).not.toMatch(/optimized dependencies changed|new dependencies optimized|reloading/)
  expect(w.loads()).toBe(1)
  expect(w.errors).toEqual([])
  test.info().annotations.push({ type: 'first load', description: `${firstPaint} ms to the open panel, ${w.loads()} load, ${w.errors.length} errors` })

  // One store for the app's hook, the demo module and the overlay.
  const order = await page.evaluate(() => (window as any).__MINI_EDITOR__.order)
  expect(order).toEqual(expect.arrayContaining(['button.radius', 'button.ease', 'demo.radius', 'demo.color', 'demo.spring']))
  const button = page.locator('button.counter')
  await expect(button).toHaveCSS('border-radius', '8px')
  await expect(button).toHaveCSS('transition-timing-function', 'cubic-bezier(0.4, 0, 0.2, 1)')
  await page.evaluate(() => (window as any).__MINI_EDITOR__.set('button.radius', 18))
  await expect(button).toHaveCSS('border-radius', '18px')
  await page.evaluate(() => (window as any).__MINI_EDITOR__.set('demo.radius', 4))
  await expect(page.locator('#mini-editor-demo')).toHaveCSS('border-radius', '4px')

  // Save writes both files.
  await page.locator('mini-editor .foot .btn:not(.ghost)').click()
  await expect.poll(() => fs.readFileSync(path.join(dir, 'src/App.tsx'), 'utf8')).toContain(`tune('button.radius', 18)`)
  await expect.poll(() => fs.readFileSync(path.join(dir, 'src/mini-editor-demo.ts'), 'utf8')).toContain(`tune('demo.radius', 4, { min: 0, max: 28 })`)
  expect(w.errors).toEqual([])

  // The save route under Vite: the token is only in /ping for this machine, never in served JS, and a foreign
  // Origin or a rebinding Host is refused whatever Vite's own cors setting is.
  const ping = await (await fetch(`${URL}__mini-editor/ping`)).json()
  expect(ping.token).toMatch(/^[\w-]{32}$/)
  expect(JSON.stringify(ping)).not.toContain(dir)
  for (const f of ['src/App.tsx', 'src/mini-editor-demo.ts', '@id/@qbeka/mini-editor']) expect(await (await fetch(URL + f)).text()).not.toContain(ping.token)
  const evil = await fetch(`${URL}__mini-editor/save`, { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json', 'x-mini-editor-token': ping.token }, body: JSON.stringify({ id: 'button.radius', kind: 'number', value: 1 }) })
  expect(evil.status).toBe(403)
  expect(evil.headers.get('access-control-allow-origin')).toBeNull()
  const noToken = await fetch(`${URL}__mini-editor/save`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'button.radius', kind: 'number', value: 1 }) })
  expect(noToken.status).toBe(403)
  const bad = await fetch(`${URL}__mini-editor/save`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mini-editor-token': ping.token }, body: JSON.stringify({ id: 'button.ease', kind: 'bezier', value: [0.4, 0, 0.2] }) })
  expect(bad.status).toBe(400)
  expect(fs.readFileSync(path.join(dir, 'src/App.tsx'), 'utf8')).toContain(`tune('button.radius', 18)`)
})

test('the demo opens the panel only once', async ({ page }) => {
  const w = watch(page)
  await page.addInitScript(() => localStorage.setItem('mini-editor:demo', '1'))
  await page.goto(URL)
  await expect(page.locator('mini-editor .pill')).toBeVisible()
  await expect(page.locator('mini-editor .panel')).not.toHaveAttribute('data-open', 'true')
  expect(w.errors).toEqual([])
})

test('build ships no editor code and no badge', async () => {
  const r = await run(path.join(dir, 'node_modules/.bin/vite'), ['build'], { cwd: dir })
  expect(r.code, r.out).toBe(0)
  const js = walk(path.join(dir, 'dist')).filter((f) => f.endsWith('.js'))
  expect(scan(js).hits).toEqual([])
})

test('clean restores the app, and the inlined ease is valid CSS', async ({ page }) => {
  await server?.stop()
  server = undefined
  const r = await run('node', [path.join(dir, 'node_modules/@qbeka/mini-editor/dist/cli.js'), 'clean', '--no-install'], { cwd: dir })
  expect(r.code, r.out).toBe(0)
  for (const f of ['index.html', 'vite.config.ts', 'src/main.tsx']) expect(fs.readFileSync(path.join(dir, f), 'utf8')).toBe(original[f])
  expect(fs.existsSync(path.join(dir, 'src/mini-editor-demo.ts'))).toBe(false)
  expect(fs.existsSync(path.join(dir, 'AGENTS.md'))).toBe(false)
  const app = fs.readFileSync(path.join(dir, 'src/App.tsx'), 'utf8')
  expect(app).toBe(
    original['src/App.tsx']
      .replace(`import { tune, bezier } from '@qbeka/mini-editor'\n`, '')
      .replace(`tune('button.radius', 8)`, '18')
      .replace(`tune('button.ease', bezier(0.4, 0, 0.2, 1))`, `'cubic-bezier(0.4, 0, 0.2, 1)'`),
  )
  expect(r.out).not.toContain('note:')

  const b = await run(path.join(dir, 'node_modules/.bin/vite'), ['build'], { cwd: dir })
  expect(b.code, b.out).toBe(0)
  server = start(path.join(dir, 'node_modules/.bin/vite'), ['preview', '--port', String(PREVIEW), '--strictPort'], { cwd: dir })
  await waitFor(`http://localhost:${PREVIEW}/`, 30_000, server)
  const w = watch(page)
  await page.goto(`http://localhost:${PREVIEW}/`)
  const button = page.locator('button.counter')
  await expect(button).toHaveCSS('transition-timing-function', 'cubic-bezier(0.4, 0, 0.2, 1)')
  await expect(button).toHaveCSS('transition-duration', '0.3s')
  await expect(button).toHaveCSS('border-radius', '18px')
  expect(w.errors).toEqual([])
})
