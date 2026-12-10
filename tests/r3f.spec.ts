// End to end on React Three Fiber: drag the in-scene translate gizmo, Save, check the bytes.
import { test, expect } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, start, waitFor, type Proc } from './helpers'

const APP = path.join(ROOT, 'examples/r3f')
const FILE = path.join(APP, 'src/App.tsx')
const PORT = 47192
const URL = `http://localhost:${PORT}/`
const W = 1280, H = 800

let server: Proc
let original = ''

test.use({ viewport: { width: W, height: H } })
test.beforeAll(async () => {
  original = fs.readFileSync(FILE, 'utf8')
  server = start('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: APP })
  await waitFor(URL, 120_000, server)
})
test.afterAll(async () => {
  fs.writeFileSync(FILE, original)
  await server?.stop()
})
test.afterEach(() => fs.writeFileSync(FILE, original))

// Project a world point with the example's camera (position [4,3,6], target [0,0.8,0], fov 40).
function project(p: number[]) {
  const eye = [4, 3, 6], target = [0, 0.8, 0]
  const sub = (a: number[], b: number[]) => a.map((v, i) => v - b[i])
  const norm = (a: number[]) => a.map((v) => v / Math.hypot(...a))
  const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
  const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0)
  const f = norm(sub(target, eye)), r = norm(cross(f, [0, 1, 0])), u = cross(r, f)
  const d = sub(p, eye)
  const z = dot(d, f), k = 1 / Math.tan((40 * Math.PI) / 360)
  return [W / 2 + ((dot(d, r) / z) * k * H) / 2, H / 2 - ((dot(d, u) / z) * k * H) / 2]
}

/** Screen point `px` pixels from a world point along a world axis (the gizmo is sized in pixels). */
function along(p: number[], axis: number[], px: number) {
  const o = project(p), e = project(p.map((v, i) => v + axis[i] * 0.01))
  const dx = e[0] - o[0], dy = e[1] - o[1], l = Math.hypot(dx, dy)
  return [o[0] + (dx / l) * px, o[1] + (dy / l) * px]
}

/** Red pixels of the X arrow `px` out from the logo centre: the gizmo is drawn (and on top of the logo). */
async function redAt(page: import('@playwright/test').Page, px: number) {
  const [x, y] = along([0, 1, 0], [1, 0, 0], px)
  const shot = await page.screenshot({ clip: { x: x - 2, y: y - 2, width: 5, height: 5 } })
  const { PNG } = await import('pngjs')
  const img = PNG.sync.read(shot)
  let red = 0
  for (let i = 0; i < img.data.length; i += 4) if (img.data[i] > 150 && img.data[i + 1] < 120) red++
  return red
}

/** Open the transform row and wait until the gizmo is actually on screen (no fixed sleeps: a loaded machine can take seconds). */
/** Mean x of the logo's near-black pixels in a band through its start: the mesh on screen, not the stored value. */
async function logoX(page: import('@playwright/test').Page) {
  const [x, y] = along([0, 1, 0], [1, 0, 0], 0)
  const clip = { x: Math.max(0, x - 160), y: y - 50, width: 480, height: 100 }
  const img = (await import('pngjs')).PNG.sync.read(await page.screenshot({ clip }))
  let sum = 0, n = 0
  for (let i = 0; i < img.width * img.height; i++) {
    const [r, g, b] = [img.data[i * 4], img.data[i * 4 + 1], img.data[i * 4 + 2]]
    if (r < 70 && g < 70 && b < 70) (sum += i % img.width), n++
  }
  return n ? clip.x + sum / n : NaN
}

async function openGizmo(page: import('@playwright/test').Page) {
  await page.goto(URL)
  await page.waitForFunction(() => (window as any).__MINI_EDITOR__?.entries.has('logo.transform'), null, { timeout: 60_000 })
  await page.locator('.pill').click()
  await page.locator('[data-id="logo.transform"] .rowhead').click()
  await expect.poll(() => redAt(page, 50), { timeout: 60_000, intervals: [100, 250, 500] }).toBeGreaterThan(0)
  await expect.poll(() => redAt(page, 40), { timeout: 10_000 }).toBeGreaterThan(0)
}

test('transform gizmo: drag the X arrow in the scene, save', async ({ page }) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await openGizmo(page)
  const [x0, y0] = along([0, 1, 0], [1, 0, 0], 50)
  const [x1, y1] = along([0, 1, 0], [1, 0, 0], 170)
  const before = await logoX(page)
  const value = () => page.evaluate(() => JSON.parse(JSON.stringify((window as any).__MINI_EDITOR__.entries.get('logo.transform').value)))
  await page.mouse.move(x0, y0)
  await page.mouse.down()
  await page.mouse.move(x1, y1, { steps: 16 })
  await page.mouse.up()
  await expect.poll(async () => (await value()).position[0], { timeout: 10_000 }).toBeGreaterThan(0.5)
  // the mesh itself follows, as well as the stored value
  await expect.poll(async () => (await logoX(page)) - before, { timeout: 5_000 }).toBeGreaterThan(40)
  const v = await value()
  expect(v.position[1]).toBe(1)
  expect(v.position[2]).toBe(0)
  await page.keyboard.press('Meta+s')
  await expect(page.locator('.strip, .diff').first()).toBeVisible()
  const x = String(Number(v.position[0].toFixed(4)))
  expect(fs.readFileSync(FILE, 'utf8')).toBe(original.replace('position: [0, 1, 0]', `position: [${x}, 1, 0]`))
  expect(errors).toEqual([])
})

test('gizmo draws on top of meshes (depthTest off)', async ({ page }) => {
  test.setTimeout(120_000)
  // the logo is black; openGizmo waits for the X arrow's red over it, 40px out from the centre
  await openGizmo(page)
  expect(await redAt(page, 40)).toBeGreaterThan(0)
})

test('edit in scene: the panel steps aside, drag an anchor and a tangent handle in the live scene, save', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.goto(URL)
  await page.locator('.pill').click()
  await page.waitForFunction(() => (window as any).__MINI_EDITOR__.entries.has('orbiter.path'))
  await page.locator('[data-id="orbiter.path"] .rowhead').click()
  await page.waitForTimeout(400)
  await page.locator('[data-id="orbiter.path"] button[aria-label="Edit in scene"]').click()
  await expect(page.locator('.scenebar')).toBeVisible()
  await page.waitForTimeout(400)
  expect(await page.locator('.panel').evaluate((el) => getComputedStyle(el).opacity)).toBe('0')
  const pts: number[][] = await page.evaluate(() => (window as any).__MINI_EDITOR__.entries.get('orbiter.path').value.map((p: number[]) => p.slice()))
  // drag anchor 2 straight up on screen
  const [ax, ay] = project(pts[2])
  await page.mouse.move(ax, ay)
  await page.waitForTimeout(80)
  await page.mouse.down()
  await page.mouse.move(ax, ay - 60, { steps: 12 })
  await page.mouse.up()
  await page.waitForTimeout(150)
  const moved: number[][] = await page.evaluate(() => (window as any).__MINI_EDITOR__.entries.get('orbiter.path').value.map((p: number[]) => p.slice()))
  expect(moved[2][1]).toBeGreaterThan(pts[2][1] + 0.2)
  expect(moved[0]).toEqual(pts[0])
  // the selected anchor shows its handles: drag the outgoing one
  const h = await page.evaluate(() => {
    const s = (window as any).__MINI_EDITOR__
    const v = s.entries.get('orbiter.path').value
    return v[s.point]
  })
  expect(h.length).toBe(3)
  const H: number[] = await page.evaluate(() => {
    const s = (window as any).__MINI_EDITOR__
    const p = s.entries.get('orbiter.path').value as number[][]
    const n = p.length, i = s.point
    const prev = p[(i - 1 + n) % n], next = p[(i + 1) % n]
    return [0, 1, 2].map((d) => p[i][d] + (next[d] - prev[d]) / 6)
  })
  const [hx, hy] = project(H)
  await page.mouse.move(hx, hy)
  await page.waitForTimeout(80)
  await page.mouse.down()
  await page.mouse.move(hx + 40, hy + 30, { steps: 10 })
  await page.mouse.up()
  const withHandle: number[][] = await page.evaluate(() => (window as any).__MINI_EDITOR__.entries.get('orbiter.path').value.map((p: number[]) => p.slice()))
  expect(withHandle[2].length).toBe(6)
  await page.locator('.scenebar .btn:not(.ghost)').click()
  await expect(page.locator('.strip, .diff').first()).toBeVisible()
  const out = fs.readFileSync(FILE, 'utf8')
  expect(out).toBe(original.replace('[1.6, 1.4, -1.8]', `[${withHandle[2].join(', ')}]`))
  await page.locator('.scenebar .btn.ghost').click()
  await expect(page.locator('.scenebar')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('uniforms and closed 3D path save exactly', async ({ page }) => {
  await page.goto(URL)
  await page.locator('.pill').click()
  await page.waitForFunction(() => (window as any).__MINI_EDITOR__.entries.has('orbiter.path')) // read inside useFrame
  await page.evaluate(() => {
    const s = (window as any).__MINI_EDITOR__
    s.set('floor.uniforms', { uAmount: { value: 0.6 }, uTint: { value: [0.9, 0.3, 0.2] }, uScale: { value: 6 } })
    const p = s.entries.get('orbiter.path').value.map((q: number[]) => q.slice())
    p[1] = [-1, 2.75, -1.5]
    s.set('orbiter.path', p)
  })
  await page.keyboard.press('Meta+s')
  await expect(page.locator('.strip, .diff').first()).toBeVisible()
  expect(fs.readFileSync(FILE, 'utf8')).toBe(
    original
      .replace('uniforms({ uAmount: 0.35, uTint: [0.15, 0.39, 0.92], uScale: 6 })', 'uniforms({ uAmount: 0.6, uTint: [0.9, 0.3, 0.2], uScale: 6 })')
      .replace('[-1, 2.2, -1.5]', '[-1, 2.75, -1.5]'),
  )
})

test('a 3D path in an R3F scene has no duplicate mini view: the drawer steps through points', async ({ page }) => {
  await page.goto(URL)
  await page.locator('.pill').click()
  await page.waitForFunction(() => (window as any).__MINI_EDITOR__.entries.has('orbiter.path'))
  await page.locator('[data-id="orbiter.path"] .rowhead').click()
  await page.waitForTimeout(300)
  await expect(page.locator('[data-id="orbiter.path"] canvas')).toHaveCount(0)
  const n = await page.evaluate(() => (window as any).__MINI_EDITOR__.entries.get('orbiter.path').value.length)
  await expect(page.locator('[data-id="orbiter.path"] [data-point]')).toHaveCount(n)
  await page.locator('[data-id="orbiter.path"] [data-point="2"]').click()
  expect(await page.evaluate(() => (window as any).__MINI_EDITOR__.point)).toBe(2)
})

test('camera: the drawer shows the frustum; drag the eye across the ground, save', async ({ page }) => {
  await page.goto(URL)
  await page.locator('.pill').click()
  await page.locator('[data-id="scene.camera"] .rowhead').click()
  await page.waitForTimeout(300)
  await expect(page.locator('.camview polygon')).toHaveCount(1)
  const before = await page.evaluate(() => structuredClone((window as any).__MINI_EDITOR__.entries.get('scene.camera').value))
  const b = (await page.locator('[data-cam="position"] circle').last().boundingBox())!
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width / 2 - 30, b.y + b.height / 2 + 8, { steps: 8 })
  await page.mouse.up()
  const after = await page.evaluate(() => (window as any).__MINI_EDITOR__.entries.get('scene.camera').value)
  expect(after.position[1]).toBe(before.position[1])
  expect(after.position[0] !== before.position[0] || after.position[2] !== before.position[2]).toBe(true)
  expect(after.target).toEqual(before.target)
  await page.keyboard.press('Meta+s')
  await expect(page.locator('.strip').first()).toBeVisible()
  expect(fs.readFileSync(FILE, 'utf8')).toContain(`position: [${after.position.join(', ')}]`)
})

test('keyboard: point dots step with arrows, path X resets on a label double-click, camera handles nudge', async ({ page }) => {
  await page.goto(URL)
  await page.locator('.pill').click()
  await page.waitForFunction(() => (window as any).__MINI_EDITOR__.entries.has('orbiter.path'))
  await page.locator('[data-id="orbiter.path"] .rowhead').click()
  await page.locator('[data-id="orbiter.path"] [data-point="0"]').focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  expect(await page.evaluate(() => (window as any).__MINI_EDITOR__.point)).toBe(2)
  await expect(page.locator('[data-id="orbiter.path"] [data-point="2"]')).toBeFocused()
  await expect(page.locator('[data-id="orbiter.path"] [data-point="2"]')).toHaveAttribute('aria-checked', 'true')
  // nudge X of point 2 with the slider keys, then reset from the label
  const x = page.locator('[data-id="orbiter.path"] [role="slider"]').first()
  await x.focus()
  await page.keyboard.press('Shift+ArrowRight')
  const moved = await page.evaluate(() => (window as any).__MINI_EDITOR__.entries.get('orbiter.path').value[2][0])
  expect(moved).not.toBe(1.6)
  await x.locator('.k').dblclick()
  expect(await page.evaluate(() => (window as any).__MINI_EDITOR__.entries.get('orbiter.path').value[2][0])).toBe(1.6)
  // camera handles: arrows move across the ground, Shift for 10x
  await page.locator('[data-id="scene.camera"] .rowhead').click()
  const eye = page.locator('[data-cam="position"]')
  await eye.focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Shift+ArrowUp')
  const cam = await page.evaluate(() => (window as any).__MINI_EDITOR__.entries.get('scene.camera').value)
  expect(cam.position).toEqual([4.1, 3, 5])
  await expect(eye).toHaveAttribute('aria-valuetext', '4.1, 3, 5')
  await page.keyboard.press('Meta+z')
  await page.keyboard.press('Meta+z')
  expect((await page.evaluate(() => (window as any).__MINI_EDITOR__.entries.get('scene.camera').value)).position).toEqual([4, 3, 6])
})
