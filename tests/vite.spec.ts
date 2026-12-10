// End to end on Vite + React: drag real handles, Save, and check the exact bytes on disk.
import { test, expect, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, start, waitFor, type Proc } from './helpers'

const APP = path.join(ROOT, 'examples/vite-react')
const FILE = path.join(APP, 'src/App.tsx')
const PORT = 47190
const URL = `http://localhost:${PORT}/`
const fmt = (v: number) => String(Number(v.toFixed(4)))
const SHOTS = process.env.ME_SHOTS ?? path.join(ROOT, 'test-results/shots')

let server: Proc
let original = ''

test.beforeAll(async () => {
  original = fs.readFileSync(FILE, 'utf8')
  server = start('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: APP })
  await waitFor(URL, 60_000, server)
})
test.afterAll(async () => {
  fs.writeFileSync(FILE, original)
  await server?.stop()
})
test.afterEach(() => fs.writeFileSync(FILE, original))

async function open(page: Page, id?: string) {
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(URL)
  await page.locator('.pill').click()
  await expect(page.locator('.panel[data-open="true"]')).toBeVisible()
  if (id) {
    await page.locator(`[data-id="${id}"] .rowhead`).first().click()
    await page.waitForTimeout(450) // let the drawer spring settle before measuring handles
  }
  return errors
}

const value = (page: Page, id: string) => page.evaluate((id) => JSON.parse(JSON.stringify((window as any).__MINI_EDITOR__.entries.get(id).value)), id)

async function save(page: Page) {
  await page.locator('.foot .btn:not(.ghost)').click()
  await expect(page.locator('.strip')).toBeVisible()
}

/** Collect rAF frame intervals while `fn` runs. */
async function frames(page: Page, fn: () => Promise<void>) {
  await page.evaluate(() => {
    const w = window as any
    w.__frames = []
    let last = performance.now()
    const tick = (t: number) => {
      w.__frames.push(t - last)
      last = t
      if (w.__frames) w.__raf = requestAnimationFrame(tick)
    }
    w.__raf = requestAnimationFrame(tick)
  })
  await fn()
  return page.evaluate(() => {
    const w = window as any
    cancelAnimationFrame(w.__raf)
    const f: number[] = w.__frames.slice(2)
    w.__frames = null
    return f
  })
}

function stats(f: number[]) {
  const s = [...f].sort((a, b) => a - b)
  const p95 = s[Math.floor(s.length * 0.95)]
  const avg = f.reduce((a, b) => a + b, 0) / f.length
  return { n: f.length, avgMs: +avg.toFixed(2), p95Ms: +p95.toFixed(2), fps: +(1000 / avg).toFixed(1) }
}

test('bezier: drag a handle, save, exact bytes on disk', async ({ page }) => {
  const errors = await open(page, 'button.ease')
  const h = page.locator('[data-id="button.ease"] circle[data-h="0"]')
  const box = (await h.boundingBox())!
  const f = await frames(page, async () => {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 30, { steps: 30 })
    await page.mouse.up()
  })
  const v = await value(page, 'button.ease')
  expect(v[0]).not.toBe(0.2)
  await save(page)
  const expected = original.replace('bezier(0.2, 0.8, 0.2, 1)', `bezier(${fmt(v[0])}, ${fmt(v[1])}, 0.2, 1)`)
  expect(fs.readFileSync(FILE, 'utf8')).toBe(expected)
  expect(errors).toEqual([])
  const st = stats(f)
  console.log('bezier drag frames', JSON.stringify(st))
  fs.mkdirSync(path.join(ROOT, '.bench'), { recursive: true })
  fs.writeFileSync(path.join(ROOT, '.bench/frames-bezier.json'), JSON.stringify(st))
})

test('number row: scrub, save, exact bytes', async ({ page }) => {
  await open(page)
  const row = page.locator('[data-id="button.radius"] .rowhead')
  const b = (await row.boundingBox())!
  await page.mouse.move(b.x + 60, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + 180, b.y + b.height / 2, { steps: 20 })
  await page.mouse.up()
  const v = await value(page, 'button.radius')
  expect(v).toBeGreaterThan(10)
  await save(page)
  expect(fs.readFileSync(FILE, 'utf8')).toBe(original.replace(`tune('button.radius', 10,`, `tune('button.radius', ${v},`))
})

test('box: drag the width handle on the element itself', async ({ page }) => {
  await open(page, 'hero.box')
  const h = page.locator('.boxlayer .h.edge-x')
  const b = (await h.boundingBox())!
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width / 2 + 40, b.y + b.height / 2, { steps: 10 })
  await page.mouse.up()
  const v = await value(page, 'hero.box')
  expect(v.width).toBe(460)
  await save(page)
  expect(fs.readFileSync(FILE, 'utf8')).toBe(original.replace('box({ width: 420,', 'box({ width: 460,'))
})

test('box: drags follow the cursor (cumulative, no drift); the drawer drops the duplicate diagram', async ({ page }) => {
  await open(page, 'hero.box')
  // the element shows the box, so the drawer has only the numeric rows
  await expect(page.locator('[data-id="hero.box"] .ed svg.canvas')).toHaveCount(0)
  await expect(page.locator('[data-id="hero.box"] .ed .bar .k')).toHaveText(['Width', 'Padding', 'Radius'])
  const center = async (sel: string) => {
    const b = (await page.locator(sel).boundingBox())!
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  }
  // width: 40 px in many small steps is exactly +40
  let c = await center('.boxlayer .h.edge-x')
  await page.mouse.move(c.x, c.y)
  await page.mouse.down()
  await page.mouse.move(c.x + 40, c.y, { steps: 40 })
  await page.mouse.up()
  expect((await value(page, 'hero.box')).width).toBe(460)
  // radius: the handle sits on the corner arc and stays under the pointer
  c = await center('.boxlayer .h.rad')
  const r0 = (await value(page, 'hero.box')).borderRadius
  const rect = await page.evaluate(() => document.querySelector('[data-tune="hero.box"]')!.getBoundingClientRect().toJSON())
  const DIAG = 1 - Math.SQRT1_2
  expect(Math.abs(c.x - (rect.left + r0 * DIAG))).toBeLessThan(1)
  await page.mouse.move(c.x, c.y)
  await page.mouse.down()
  await page.mouse.move(c.x + 10, c.y + 10, { steps: 10 })
  await page.mouse.up()
  const r1 = (await value(page, 'hero.box')).borderRadius
  // a 10 px move along both axes is 10 / (1 - 1/sqrt2) of radius, no accumulated rounding
  expect(r1 - r0).toBe(Math.round(10 / DIAG))
  await page.waitForTimeout(50)
  const after = await center('.boxlayer .h.rad')
  expect(Math.abs(after.x - (c.x + 10))).toBeLessThan(1)
  expect(Math.abs(after.y - (c.y + 10))).toBeLessThan(1)
  // padding: 12 px down is exactly +12
  c = await center('.boxlayer .h.padh')
  const p0 = (await value(page, 'hero.box')).padding
  await page.mouse.move(c.x, c.y)
  await page.mouse.down()
  await page.mouse.move(c.x, c.y + 12, { steps: 12 })
  await page.mouse.up()
  expect((await value(page, 'hero.box')).padding).toBe(p0 + 12)
  expect(fs.readFileSync(FILE, 'utf8')).toBe(original)
})

test('box: the diagram stays as the fallback when no element is tagged', async ({ page }) => {
  await page.goto(URL)
  await page.evaluate(() => document.querySelector('[data-tune="hero.box"]')!.removeAttribute('data-tune'))
  await page.locator('.pill').click()
  await page.locator('[data-id="hero.box"] .rowhead').click()
  await expect(page.locator('[data-id="hero.box"] .ed svg.canvas')).toHaveCount(1)
  await expect(page.locator('.boxlayer')).toHaveCount(0)
})

test('colour plane: the handle is drawn whole at the gamut corners, light and dark', async ({ page }) => {
  const errors = await open(page, 'hero.accent')
  const plane = page.locator('[data-id="hero.accent"] .plane')
  const knob = plane.locator('.knob')
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') await page.locator('.head button[aria-label="Theme"]').click()
    for (const [hex, at] of [['#ffffff', [0, 0]], ['#000000', [0, 1]], ['#0000ff', null]] as const) {
      await page.evaluate((h) => (window as any).__MINI_EDITOR__.set('hero.accent', h), hex)
      await page.waitForTimeout(60)
      const cv = (await plane.locator('canvas').boundingBox())!
      const k = (await knob.boundingBox())!
      // never clipped: the full ring is visible, inside the drawer
      expect(k.width).toBeGreaterThan(13)
      const clipped = await knob.evaluate((el) => {
        const r = el.getBoundingClientRect()
        const d = el.closest('.drawer > div')!.getBoundingClientRect()
        return r.top < d.top || r.bottom > d.bottom || r.left < d.left || r.right > d.right
      })
      expect(clipped).toBe(false)
      // the track is inset by the knob radius, so the knob sits whole inside the plane even at a corner
      expect(k.x).toBeGreaterThanOrEqual(cv.x - 0.5)
      expect(k.y).toBeGreaterThanOrEqual(cv.y - 0.5)
      expect(k.x + k.width).toBeLessThanOrEqual(cv.x + cv.width + 0.5)
      expect(k.y + k.height).toBeLessThanOrEqual(cv.y + cv.height + 0.5)
      if (at) {
        expect(Math.abs(k.x + k.width / 2 - (cv.x + 8 + at[0] * (cv.width - 16)))).toBeLessThan(1)
        expect(Math.abs(k.y + k.height / 2 - (cv.y + 8 + at[1] * (cv.height - 16)))).toBeLessThan(1.5)
      }
      await page.screenshot({ path: `${SHOTS}/color-${hex.slice(1)}-${theme}.png`, clip: { x: cv.x - 16, y: cv.y - 16, width: cv.width + 32, height: cv.height + 60 } })
    }
  }
  expect(errors).toEqual([])
})

test('colour, spring and gradient save through their editors', async ({ page }) => {
  await open(page, 'button.spring')
  // drag the response graph: right = softer
  const g = (await page.locator('[data-id="button.spring"] svg.canvas').boundingBox())!
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2)
  await page.mouse.down()
  await page.mouse.move(g.x + g.width / 2 + 50, g.y + g.height / 2 - 10, { steps: 10 })
  await page.mouse.up()
  const s = await value(page, 'button.spring')
  expect(s.stiffness).toBeLessThan(300)
  // colour plane
  await page.locator('[data-id="hero.accent"] .rowhead').click()
  await page.waitForTimeout(450)
  const c = (await page.locator('[data-id="hero.accent"] canvas.canvas').first().boundingBox())!
  await page.mouse.click(c.x + c.width * 0.4, c.y + c.height * 0.4)
  const accent = await value(page, 'hero.accent')
  expect(accent).toMatch(/^#[0-9a-f]{6}$/)
  await save(page)
  const out = fs.readFileSync(FILE, 'utf8')
  const expected = original
    .replace('spring({ stiffness: 300, damping: 30 })', `spring({ stiffness: ${fmt(s.stiffness)}, damping: ${fmt(s.damping)} })`)
    .replace(`'#2563eb'`, `'${accent}'`)
  expect(out).toBe(expected)
})

test('undo, redo and A/B', async ({ page }) => {
  await open(page)
  await page.evaluate(() => (window as any).__MINI_EDITOR__.set('button.radius', 4))
  await page.keyboard.press('Alt+KeyA')
  await page.evaluate(() => (window as any).__MINI_EDITOR__.set('button.radius', 16))
  expect(await value(page, 'button.radius')).toBe(16)
  await page.keyboard.press('\\')
  expect(await value(page, 'button.radius')).toBe(4)
  await page.keyboard.press('\\')
  expect(await value(page, 'button.radius')).toBe(16)
  await page.locator('[data-id="button.radius"]').hover()
  await page.keyboard.press('Meta+z')
  expect(await value(page, 'button.radius')).toBe(4)
  await page.keyboard.press('Meta+Shift+z')
  expect(await value(page, 'button.radius')).toBe(16)
  // nothing was saved
  expect(fs.readFileSync(FILE, 'utf8')).toBe(original)
})

test('A/B never drops an edit: save A, B stays recoverable (review steps)', async ({ page }) => {
  const errors = await open(page)
  const ab = page.locator('.head .ab')
  // an edit both takes share, made before comparing
  await page.evaluate(() => (window as any).__MINI_EDITOR__.set('hero.accent', '#e5484d'))
  await ab.click() // capture A, keep tuning B
  await expect(ab.locator('b[data-side="B"]')).toHaveAttribute('data-on', 'true')
  // scrub radius in B with the real row
  const row = page.locator('[data-id="button.radius"] .rowhead')
  const b = (await row.boundingBox())!
  await page.mouse.move(b.x + 60, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + 200, b.y + b.height / 2, { steps: 20 })
  await page.mouse.up()
  const tuned = await value(page, 'button.radius')
  expect(tuned).toBeGreaterThan(10)
  await ab.click() // show A
  await expect(ab.locator('b[data-side="A"]')).toHaveAttribute('data-on', 'true')
  expect(await value(page, 'button.radius')).toBe(10)
  await expect(ab.locator('b[data-side="B"]')).toHaveAttribute('data-unsaved', 'true')
  await expect(ab).toHaveAttribute('aria-label', 'Compare A and B, showing A, B unsaved')
  // save writes A, the side that is showing
  await save(page)
  const afterA = original.replace(`'#2563eb'`, `'#e5484d'`)
  expect(fs.readFileSync(FILE, 'utf8')).toBe(afterA)
  await expect(page.locator('.strip .chg')).toHaveCount(1)
  await expect(page.locator('.strip .chg')).toHaveAttribute('data-value', '#e5484d')
  // B is kept and still marked unsaved
  await expect(ab.locator('b[data-side="B"]')).toHaveAttribute('data-unsaved', 'true')
  await ab.click()
  expect(await value(page, 'button.radius')).toBe(tuned)
  expect(await value(page, 'hero.accent')).toBe('#e5484d')
  await page.locator('.foot .btn:not(.ghost)').click()
  await expect.poll(() => fs.readFileSync(FILE, 'utf8')).toBe(afterA.replace(`tune('button.radius', 10,`, `tune('button.radius', ${tuned},`))
  // A's radius 10 is the literal the file held before saving B: not unsaved work, so no dot
  await expect(ab.locator('b[data-side="A"]')).toHaveAttribute('data-unsaved', 'false')
  await expect(ab).toHaveAttribute('aria-label', 'Compare A and B, showing B')
  await expect(page.locator('.pill .dot')).toHaveAttribute('data-on', 'false')
  expect(errors).toEqual([])
})

test('save strip: changed tokens only, file:line, rolls in, then leaves', async ({ page }) => {
  await page.addInitScript(() => ((globalThis as any).__MINI_EDITOR_DIFF_MS__ = 1500))
  await open(page)
  await page.evaluate(() => (window as any).__MINI_EDITOR__.set('button.radius', 16))
  await page.keyboard.press('Meta+s')
  const strip = page.locator('.strip')
  await expect(strip).toBeVisible()
  await expect(strip.locator('.sl')).toHaveCount(1)
  await expect(strip.locator('.loc')).toHaveText('App.tsx:11')
  await expect(strip.locator('.pre')).toHaveText(`tune('button.radius', `)
  await expect(strip.locator('.chg')).toHaveAttribute('data-value', '16')
  // digits roll: the changed digit has old and new stacked in a cell
  await expect(strip.locator('.chg .cell .col i')).toHaveText(['0', '6'])
  // pinned bottom, left of the panel, no overlap
  await page.waitForTimeout(400) // let the entrance spring settle
  const sb = (await strip.boundingBox())!
  const pb = (await page.locator('.panel').boundingBox())!
  expect(sb.x + sb.width).toBeLessThanOrEqual(pb.x - 4)
  expect(Math.round(page.viewportSize()!.height - (sb.y + sb.height))).toBe(16)
  await expect(strip).toHaveCount(0, { timeout: 4000 })
})

test('save strip: a path keeps its spaces and only numbers sit under the underline', async ({ page }) => {
  // the save server answers with a real path diff (points of 3 and 6 numbers); nothing touches disk
  const before = `  path: tune('scene.path', path([\n    [7, 3.2, -16],\n    [-0.5, -0.6, 2.6],\n    [3.2, -0.8, 2.2],\n  ])),`
  const after = `  path: tune('scene.path', path([\n    [6, 3.2, -15],\n    [-0.5, -0.6, 2.6, 1.343, -0.177, 0.289],\n    [3.2, -0.8, 2.2],\n  ])),`
  await page.route('**/__mini-editor/save', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, file: 'src/scene.ts', diff: [{ line: 6, before, after }] }) }))
  await page.addInitScript(() => ((globalThis as any).__MINI_EDITOR_DIFF_MS__ = 60_000))
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page)
  await page.evaluate(() => (window as any).__MINI_EDITOR__.set('button.radius', 16))
  await page.keyboard.press('Meta+s')
  const strip = page.locator('.strip')
  await expect(strip).toBeVisible()
  await page.waitForTimeout(900) // let the digits roll in
  // the line as it reads once rolled: each changed span shows its new value
  const code = await strip.locator('.code').evaluate((el) => [...el.children].map((c) => (c.classList.contains('chg') ? c.getAttribute('data-value') : c.textContent)).join(''))
  const line = (await strip.locator('.pre').textContent()) + code
  expect(line).toContain('[6, 3.2, -15], [-0.5, -0.6, 2.6, 1.343, -0.177, 0.289]')
  expect(line).not.toMatch(/,[^\s…]/)
  const vals = await strip.locator('.chg').evaluateAll((els) => els.map((e) => e.getAttribute('data-value')))
  expect(vals).toEqual(['6', '-15', '1.343', '-0.177', '0.289'])
  // the underline spans only the number
  for (const t of await strip.locator('.chg').allTextContents()) expect(t.replace(/\s/g, '')).toMatch(/^-?[\d.]+$/)
  await strip.screenshot({ path: `${SHOTS}/strip-path-1440.png` })
  expect(fs.readFileSync(FILE, 'utf8')).toBe(original)
})

test('save strip at 390px: never clipped, never over the panel', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page)
  await page.evaluate(() => {
    const s = (window as any).__MINI_EDITOR__
    s.set('button.radius', 16)
    s.set('hero.bg', 'linear-gradient(in oklab 135deg, #f6d5c8 12.5%, #c9d8f0 100%)')
    s.set('button.spring', { type: 'spring', stiffness: 240, damping: 19.5, mass: 1 })
  })
  await save(page)
  await page.waitForTimeout(500)
  const sb = (await page.locator('.strip').boundingBox())!
  const pb = (await page.locator('.panel').boundingBox())!
  expect(sb.x).toBeGreaterThanOrEqual(0)
  expect(sb.x + sb.width).toBeLessThanOrEqual(390)
  expect(sb.y + sb.height).toBeLessThanOrEqual(844)
  expect(pb.y + pb.height).toBeLessThanOrEqual(sb.y)
  // no line overflows its strip
  const over = await page.locator('.strip .sl').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).length)
  expect(over).toBe(0)
})

test('save failure reads as one calm line, edits stay', async ({ page }) => {
  await page.route('**/__mini-editor/save', (route) => route.fulfill({ status: 404, body: '' }))
  await open(page)
  await page.evaluate(() => (window as any).__MINI_EDITOR__.set('button.radius', 16))
  await page.locator('.foot .btn:not(.ghost)').click()
  const err = page.locator('.strip .sl.err')
  await expect(err).toBeVisible()
  await expect(page.locator('.strip')).toHaveAttribute('data-state', 'error')
  const text = (await err.innerText()).replace(/\s+/g, ' ')
  expect(text).toContain('Not saved')
  expect(text).not.toMatch(/JSON|Unexpected|[{}]/)
  expect(await value(page, 'button.radius')).toBe(16)
  await expect(page.locator('[data-id="button.radius"] .dot')).toHaveAttribute('data-on', 'true')
  expect(fs.readFileSync(FILE, 'utf8')).toBe(original)
})

test('no helper text: tooltip loc, double-click reset, Backspace removes a stop, stops inside the bar', async ({ page }) => {
  await open(page, 'hero.bg')
  await expect(page.locator('.edfoot, .link')).toHaveCount(0)
  await expect(page.locator('[data-id="hero.bg"] .rowhead .label')).toHaveAttribute('title', 'src/App.tsx:7')
  // stops never hang past the bar
  const bar = (await page.locator('[data-id="hero.bg"] .gbar').boundingBox())!
  for (const s of await page.locator('[data-id="hero.bg"] .gstop').all()) {
    const r = (await s.boundingBox())!
    expect(r.x - 3.5).toBeGreaterThanOrEqual(bar.x - 0.5)
    expect(r.x + r.width + 3.5).toBeLessThanOrEqual(bar.x + bar.width + 0.5)
  }
  // add a stop, then Backspace removes it
  await page.locator('[data-id="hero.bg"] .gbar').dblclick({ position: { x: bar.width / 2, y: 20 } })
  await expect(page.locator('[data-id="hero.bg"] .gstop')).toHaveCount(3)
  await page.locator('[data-id="hero.bg"] .gstop[data-stop="1"]').click()
  await page.keyboard.press('Backspace')
  await expect(page.locator('[data-id="hero.bg"] .gstop')).toHaveCount(2)
  // double-click a label to reset; the reset also has an accessible name
  await page.evaluate(() => (window as any).__MINI_EDITOR__.set('button.radius', 16))
  await expect(page.getByRole('button', { name: 'Reset radius' })).toHaveCount(1)
  await page.locator('[data-id="button.radius"] .k').dblclick()
  expect(await value(page, 'button.radius')).toBe(10)
  await expect(page.getByRole('button', { name: 'Reset radius' })).toHaveCount(0)
  expect(fs.readFileSync(FILE, 'utf8')).toBe(original)
})

test('box: the tag and the panel show the same number, border-box dimmer', async ({ page }) => {
  await open(page, 'hero.box')
  await expect(page.locator('[data-id="hero.box"] .rowhead .val')).toHaveText('width 420')
  const tag = page.locator('.boxlayer .tag')
  await expect(tag).toContainText('width 420')
  const bb = await page.evaluate(() => {
    const r = document.querySelector('[data-tune="hero.box"]')!.getBoundingClientRect()
    return `${Math.round(r.width)}×${Math.round(r.height)}`
  })
  await expect(tag.locator('span')).toHaveText(bb)
  expect(Number(await tag.locator('span').evaluate((e) => getComputedStyle(e).opacity))).toBeLessThan(1)
})

test('reduced motion: the strip shows final values at once and still leaves', async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce' })
  const page = await ctx.newPage()
  await page.addInitScript(() => ((globalThis as any).__MINI_EDITOR_DIFF_MS__ = 800))
  await open(page)
  await page.evaluate(() => (window as any).__MINI_EDITOR__.set('button.radius', 16))
  await page.keyboard.press('Meta+s')
  const col = page.locator('.strip .chg .cell .col')
  await expect(col).toHaveCount(1)
  const st = await col.evaluate((e) => ({ anim: getComputedStyle(e).animationName, t: getComputedStyle(e).transform }))
  expect(st.anim).toBe('none')
  expect(st.t).toContain('-18') // already rolled to the new digit
  await expect(page.locator('.strip')).toHaveCount(0, { timeout: 3000 })
  await ctx.close()
})

test('overlay scale: --me-scale 1.5 scales the chrome, drags stay under the cursor', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => ((globalThis as any).__MINI_EDITOR_SCALE__ = 1.5))
  const errors = await open(page, 'button.ease')
  expect(await page.evaluate(() => document.querySelector('mini-editor')!.style.getPropertyValue('--me-scale'))).toBe('1.5')
  const panel = (await page.locator('.panel').boundingBox())!
  expect(panel.width).toBeCloseTo(450, 0)
  // still anchored to its corner
  expect(Math.round(1440 - (panel.x + panel.width))).toBe(24)
  expect(Math.round(900 - (panel.y + panel.height))).toBe(24)
  expect(panel.y).toBeGreaterThanOrEqual(0)
  // bezier: the handle lands under the cursor
  const h = (await page.locator('[data-id="button.ease"] circle[data-h="0"]').boundingBox())!
  const from = { x: h.x + h.width / 2, y: h.y + h.height / 2 }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + 45, from.y - 30, { steps: 15 })
  await page.mouse.up()
  const h2 = (await page.locator('[data-id="button.ease"] circle[data-h="0"]').boundingBox())!
  expect(Math.abs(h2.x + h2.width / 2 - (from.x + 45))).toBeLessThan(1.5)
  expect(Math.abs(h2.y + h2.height / 2 - (from.y - 30))).toBeLessThan(1.5)
  // a panel row: a drag across a quarter of the bar moves a quarter of the range (0 to 20)
  await page.locator('[data-id="button.radius"] .rowhead').scrollIntoViewIfNeeded()
  const row = (await page.locator('[data-id="button.radius"] .rowhead').boundingBox())!
  await page.mouse.move(row.x + row.width * 0.25, row.y + row.height / 2)
  await page.mouse.down()
  await page.mouse.move(row.x + row.width * 0.5, row.y + row.height / 2, { steps: 20 })
  await page.mouse.up()
  expect(await value(page, 'button.radius')).toBe(15)
  // and a click lands where it is pressed
  await page.mouse.click(row.x + row.width * 0.25, row.y + row.height / 2)
  expect(await value(page, 'button.radius')).toBe(5)
  // spring: the same feel per CSS px (75 screen px = 50 CSS px)
  await page.locator('[data-id="button.spring"] .rowhead').click()
  await page.waitForTimeout(450)
  await page.locator('[data-id="button.spring"] svg.canvas').scrollIntoViewIfNeeded()
  const g = (await page.locator('[data-id="button.spring"] svg.canvas').boundingBox())!
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2)
  await page.mouse.down()
  await page.mouse.move(g.x + g.width / 2 + 75, g.y + g.height / 2, { steps: 15 })
  await page.mouse.up()
  expect((await value(page, 'button.spring')).stiffness).toBe(Math.round(300 * Math.exp(-50 * 0.012)))
  // colour plane: the knob sits where it is clicked
  await page.locator('[data-id="hero.accent"] .rowhead').click()
  await page.waitForTimeout(450)
  await page.locator('[data-id="hero.accent"] .plane canvas').scrollIntoViewIfNeeded()
  // the panel resizes as the spring drawer closes: wait for the plane to stop moving
  const plane = page.locator('[data-id="hero.accent"] .plane canvas')
  let cv = (await plane.boundingBox())!
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(80)
    const nb = (await plane.boundingBox())!
    if (nb.y === cv.y && nb.x === cv.x) break
    cv = nb
  }
  await page.mouse.click(cv.x + cv.width * 0.3, cv.y + cv.height * 0.6)
  const k = (await page.locator('[data-id="hero.accent"] .plane .knob').boundingBox())!
  expect(Math.abs(k.x + k.width / 2 - (cv.x + cv.width * 0.3))).toBeLessThan(1.5)
  expect(Math.abs(k.y + k.height / 2 - (cv.y + cv.height * 0.6))).toBeLessThan(1.5)
  // the strip scales too and still sits beside the panel
  await page.evaluate(() => (window as any).__MINI_EDITOR__.set('button.radius', 16))
  await page.route('**/__mini-editor/save', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, file: 'src/App.tsx', diff: [{ line: 11, before: "  const radius = tune('button.radius', 5, { min: 0 })", after: "  const radius = tune('button.radius', 16, { min: 0 })" }] }) }))
  await page.keyboard.press('Meta+s')
  await expect(page.locator('.strip')).toBeVisible()
  await page.waitForTimeout(500)
  const sb = (await page.locator('.strip').boundingBox())!
  const pb = (await page.locator('.panel').boundingBox())!
  expect(sb.x + sb.width).toBeLessThanOrEqual(pb.x - 4)
  expect(Math.round(900 - (sb.y + sb.height))).toBe(24)
  await page.screenshot({ path: `${SHOTS}/scale-1.5-1440.png` })
  expect(errors).toEqual([])
  expect(fs.readFileSync(FILE, 'utf8')).toBe(original)
})

test('colour plane: hue drag holds 60fps with the DPR gamut mask', async ({ browser }) => {
  const ctx = await browser.newContext({ deviceScaleFactor: 2 })
  const page = await ctx.newPage()
  await open(page, 'hero.accent')
  const hue = (await page.locator('[data-id="hero.accent"] canvas.canvas').nth(1).boundingBox())!
  const f = await frames(page, async () => {
    await page.mouse.move(hue.x + 10, hue.y + hue.height / 2)
    await page.mouse.down()
    await page.mouse.move(hue.x + hue.width - 10, hue.y + hue.height / 2, { steps: 60 })
    await page.mouse.up()
  })
  const st = stats(f)
  console.log('hue drag frames', JSON.stringify(st))
  expect(st.p95Ms).toBeLessThan(20)
  fs.writeFileSync(path.join(ROOT, '.bench/frames-hue.json'), JSON.stringify(st))
  await ctx.close()
})

// ---- typing, click, reset, keyboard (review r3 defects 1 and 5) ----

const shadowActive = (page: Page) =>
  page.evaluate(() => {
    const a = document.querySelector('mini-editor')!.shadowRoot!.activeElement as HTMLElement | null
    return a ? { tag: a.tagName, role: a.getAttribute('role'), label: a.getAttribute('aria-label'), cls: a.className, text: a.textContent?.trim().slice(0, 24) } : null
  })

test('number row: a click never moves the value; click the value to type, Enter commits, Esc reverts, typed values clamp', async ({ page }) => {
  const errors = await open(page)
  const row = page.locator('[data-id="button.radius"]')
  const bar = row.locator('.bar')
  // a click on the label or the value, and a 2 px wobble, leave the value alone
  await row.locator('.k').click()
  expect(await value(page, 'button.radius')).toBe(10)
  const v = (await row.locator('.mono').boundingBox())!
  await page.mouse.move(v.x + v.width / 2, v.y + v.height / 2)
  await page.mouse.down()
  await page.mouse.move(v.x + v.width / 2 + 2, v.y + v.height / 2)
  await page.mouse.up()
  expect(await value(page, 'button.radius')).toBe(10)
  // that click opened the field with its text selected
  const input = row.locator('input')
  await expect(input).toBeFocused()
  expect(await input.evaluate((el: HTMLInputElement) => [el.value, el.selectionStart, el.selectionEnd])).toEqual(['10', 0, 2])
  await page.keyboard.type('14')
  await page.keyboard.press('Enter')
  expect(await value(page, 'button.radius')).toBe(14)
  await expect(input).toHaveCount(0)
  await expect(bar).toBeFocused()
  // Enter on the focused slider types too; above max clamps to max
  await page.keyboard.press('Enter')
  await page.keyboard.type('99')
  await page.keyboard.press('Enter')
  expect(await value(page, 'button.radius')).toBe(20)
  // Esc reverts
  await row.locator('.mono').click()
  await page.keyboard.type('3')
  await page.keyboard.press('Escape')
  expect(await value(page, 'button.radius')).toBe(20)
  await expect(page.locator('.panel[data-open="true"]')).toBeVisible()
  // blur commits; below min clamps to min; a unicode minus reads as a minus
  await row.locator('.mono').click()
  await page.keyboard.type('−5')
  await page.mouse.click(5, 5)
  expect(await value(page, 'button.radius')).toBe(0)
  // garbage leaves the value alone
  await row.locator('.mono').click()
  await page.keyboard.type('abc')
  await page.keyboard.press('Enter')
  expect(await value(page, 'button.radius')).toBe(0)
  // each typed value was one undo step
  await page.keyboard.press('Meta+z')
  expect(await value(page, 'button.radius')).toBe(20)
  // a click on the empty track still jumps there
  const b = (await bar.boundingBox())!
  await page.mouse.click(b.x + b.width * 0.75, b.y + b.height / 2)
  expect(await value(page, 'button.radius')).toBe(15)
  expect(errors).toEqual([])
  expect(fs.readFileSync(FILE, 'utf8')).toBe(original)
})

test('label double-click resets to the saved literal, in rows and free vec fields', async ({ page }) => {
  await open(page)
  // number row: scrub away, then double-click the label
  const row = page.locator('[data-id="button.radius"] .bar')
  const b = (await row.boundingBox())!
  await page.mouse.move(b.x + b.width * 0.5, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width * 0.8, b.y + b.height / 2, { steps: 10 })
  await page.mouse.up()
  expect(await value(page, 'button.radius')).not.toBe(10)
  await page.locator('[data-id="button.radius"] .k').dblclick()
  expect(await value(page, 'button.radius')).toBe(10)
  await page.locator('[data-id="button.ease"] .rowhead').click()
  await page.waitForTimeout(450)
  // free vec field (bezier x1): type a value, then reset from the label
  const x1 = page.locator('[data-id="button.ease"] .ed .bar').first()
  await expect(x1.locator('.k')).toHaveText('X1')
  await x1.locator('.mono').click()
  await page.keyboard.type('0.5')
  await page.keyboard.press('Enter')
  expect((await value(page, 'button.ease'))[0]).toBe(0.5)
  // a click on a free field's value never scrubs, and a label click alone does nothing
  await x1.locator('.k').click()
  expect((await value(page, 'button.ease'))[0]).toBe(0.5)
  await page.waitForTimeout(450)
  await x1.locator('.k').dblclick()
  expect(await value(page, 'button.ease')).toEqual([0.2, 0.8, 0.2, 1])
  expect(fs.readFileSync(FILE, 'utf8')).toBe(original)
})

test('Cmd+Z after a scrub works with no editor open and focus outside the panel; page fields keep their own undo', async ({ page }) => {
  await open(page)
  const row = page.locator('[data-id="button.radius"] .bar')
  const b = (await row.boundingBox())!
  await page.mouse.move(b.x + b.width * 0.5, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width * 0.9, b.y + b.height / 2, { steps: 12 })
  await page.mouse.up()
  const scrubbed = await value(page, 'button.radius')
  expect(scrubbed).toBeGreaterThan(10)
  // move focus to the page itself
  await page.mouse.click(5, 5)
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)
  expect(await page.evaluate(() => (window as any).__MINI_EDITOR__.selected)).toBe(null)
  await page.keyboard.press('Meta+z')
  expect(await value(page, 'button.radius')).toBe(10)
  await page.keyboard.press('Meta+Shift+z')
  expect(await value(page, 'button.radius')).toBe(scrubbed)
  // the user's own input: Cmd+Z there is theirs
  await page.evaluate(() => {
    const i = document.createElement('input')
    i.id = 'own'
    document.body.prepend(i)
  })
  await page.locator('#own').click()
  await page.keyboard.type('hello')
  await page.keyboard.press('Meta+z')
  expect(await value(page, 'button.radius')).toBe(scrubbed)
  expect(fs.readFileSync(FILE, 'utf8')).toBe(original)
})

test('keyboard: tab reaches rows and sliders, arrows step (Shift x10), rows expand, the pill is inert while open', async ({ page }) => {
  const errors = await open(page)
  await expect(page.locator('.pill')).toHaveJSProperty('inert', true)
  await expect(page.locator('.panel')).toHaveJSProperty('inert', false)
  // focus moved into the panel when it opened
  await expect.poll(async () => (await shadowActive(page))?.role).toBe('dialog')
  const seen: string[] = []
  for (let i = 0; i < 16; i++) {
    await page.keyboard.press('Tab')
    const a = await shadowActive(page)
    if (!a) break
    seen.push(`${a.role ?? a.tag}:${a.label ?? a.text}`)
  }
  expect(seen).not.toContain('button:Open mini-editor')
  expect(seen.some((s) => s.startsWith('button:') && s.includes('spring'))).toBe(true)
  expect(seen).toContain('slider:radius')
  const spring = page.locator('[data-id="button.spring"] .rowhead')
  await expect(spring).toHaveAttribute('role', 'button')
  await expect(spring).toHaveAttribute('aria-expanded', 'false')
  // a slider steps by its step, Shift x10, clamped to min/max; Home and End go to the bounds
  const bar = page.locator('[data-id="button.radius"] .bar')
  await expect(bar).toHaveAttribute('aria-valuemin', '0')
  await expect(bar).toHaveAttribute('aria-valuemax', '20')
  await bar.focus()
  await page.keyboard.press('ArrowRight')
  expect(await value(page, 'button.radius')).toBe(11)
  await expect(bar).toHaveAttribute('aria-valuenow', '11')
  await page.keyboard.press('Shift+ArrowLeft')
  expect(await value(page, 'button.radius')).toBe(1)
  await page.keyboard.press('Shift+ArrowRight')
  await page.keyboard.press('Shift+ArrowRight')
  expect(await value(page, 'button.radius')).toBe(20)
  await page.keyboard.press('Home')
  expect(await value(page, 'button.radius')).toBe(0)
  await page.keyboard.press('End')
  expect(await value(page, 'button.radius')).toBe(20)
  // Enter expands a row; its sliders step too
  await spring.focus()
  await page.keyboard.press('Enter')
  await expect(spring).toHaveAttribute('aria-expanded', 'true')
  await page.waitForTimeout(400)
  const stiff = page.getByRole('slider', { name: 'Stiffness' })
  await stiff.focus()
  await page.keyboard.press('Shift+ArrowLeft')
  expect((await value(page, 'button.spring')).stiffness).toBe(290)
  // the response graph is a slider too: right is stiffer
  const graph = page.getByRole('slider', { name: 'Response' })
  await graph.focus()
  await expect(graph).toBeFocused()
  await page.keyboard.press('ArrowRight')
  expect((await value(page, 'button.spring')).stiffness).toBe(Math.round(290 * Math.exp(4 * 0.012)))
  await stiff.focus()
  await page.keyboard.press('Home')
  await page.keyboard.press('Shift+ArrowRight')
  expect((await value(page, 'button.spring')).stiffness).toBe(11)
  // the colour plane and hue strip take arrows as well
  await page.locator('[data-id="hero.accent"] .rowhead').focus()
  await page.keyboard.press('Space')
  await page.waitForTimeout(400)
  const plane = page.getByRole('slider', { name: 'Lightness and chroma' })
  const l0 = Number(await plane.getAttribute('aria-valuenow'))
  await plane.focus()
  await page.keyboard.press('Shift+ArrowUp')
  await expect.poll(async () => Number(await plane.getAttribute('aria-valuenow'))).toBeCloseTo(Math.min(1, l0 + 0.05), 2)
  const hue = page.getByRole('slider', { name: 'Hue' })
  const h0 = Number(await hue.getAttribute('aria-valuenow'))
  await hue.focus()
  await page.keyboard.press('Shift+ArrowRight')
  await expect.poll(async () => Number(await hue.getAttribute('aria-valuenow'))).toBeCloseTo(Math.min(360, h0 + 10), 0)
  // closing hands focus back to the pill, which is no longer inert
  await page.locator('.head button[aria-label="Close"]').click()
  await expect(page.locator('.pill')).toHaveJSProperty('inert', false)
  await expect(page.locator('.panel')).toHaveJSProperty('inert', true)
  expect(errors).toEqual([])
  expect(fs.readFileSync(FILE, 'utf8')).toBe(original)
})

test('keyboard: bezier handles nudge with arrows', async ({ page }) => {
  await open(page, 'button.ease')
  const h = page.getByRole('slider', { name: 'Handle 1' })
  await h.focus()
  await expect(h).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Shift+ArrowUp')
  const v = await value(page, 'button.ease')
  expect(v[0]).toBeCloseTo(0.21, 5)
  expect(v[1]).toBeCloseTo(0.9, 5)
  expect(fs.readFileSync(FILE, 'utf8')).toBe(original)
})

test('save strip: a path and a spring start at a token boundary, fold newlines, one line each (1440, 390, scale 1.5)', async ({ page }) => {
  const pathBefore = `  path: tune('carousel.path', path([\n    [7, 3.2, -16],\n    [-1.2, 0.6, -3.5],\n    [-3, 0, 0.5],\n    [-0.5, -0.6, 2.6],\n    [3.2, -0.8, 2.2],\n  ])),`
  const pathAfter = `  path: tune('carousel.path', path([\n    [6, 3.4, -15],\n    [-1.2, 0.6, -3.5],\n    [-3, 0, 0.5],\n    [-0.5, -0.6, 2.6, 1.343, -0.177, 0.289],\n    [3.2, -0.8, 2.4],\n  ])),`
  const springBefore = `  spring: tune('card.spring', spring({\n    stiffness: 300,\n    damping: 30,\n  })),`
  const springAfter = `  spring: tune('card.spring', spring({\n    stiffness: 240,\n    damping: 19.5,\n  })),`
  await page.route('**/__mini-editor/save', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, file: 'src/tuned.ts', diff: [{ line: 6, before: pathBefore, after: pathAfter }, { line: 14, before: springBefore, after: springAfter }] }) }),
  )
  await page.addInitScript(() => ((globalThis as any).__MINI_EDITOR_DIFF_MS__ = 60_000))
  await page.addInitScript(() => sessionStorage.clear())
  const check = async (tag: string) => {
    await open(page)
    await page.evaluate(() => (window as any).__MINI_EDITOR__.set('button.radius', 16))
    await page.keyboard.press('Meta+s')
    const strip = page.locator('.strip')
    await expect(strip.locator('.sl')).toHaveCount(2)
    await page.waitForTimeout(900)
    const lines = await strip.locator('.sl').evaluateAll((els) =>
      els.map((sl) => {
        const code = sl.querySelector('.code')!
        const txt = [...code.childNodes].map((c) => ((c as Element).classList?.contains('chg') ? (c as Element).getAttribute('data-value') : c.textContent)).join('')
        const r = sl.getBoundingClientRect()
        return { pre: sl.querySelector('.pre')!.textContent!, text: sl.querySelector('.pre')!.textContent! + txt, h: r.height / ((sl as any).currentCSSZoom || 1), over: code.scrollWidth > code.clientWidth + 1 }
      }),
    )
    for (const l of lines) {
      expect(l.pre, tag).toMatch(/^(?:'|[A-Za-z_$[])/)
      expect(l.pre, tag).not.toMatch(/^…/)
      expect(l.text, tag).not.toMatch(/\[ \[|, \]|\( \[|\] \]/)
      expect(l.h, `${tag}: one line`).toBeLessThan(24)
      expect(l.over, `${tag}: fits`).toBe(false)
    }
    expect(lines[0].text).toContain('6, 3.4, -15')
    expect(lines[1].text).toContain('stiffness: 240')
    const sb = (await strip.boundingBox())!
    expect(sb.x).toBeGreaterThanOrEqual(0)
    expect(sb.x + sb.width).toBeLessThanOrEqual(page.viewportSize()!.width)
    await strip.screenshot({ path: `${SHOTS}/strip-tokens-${tag}.png` })
    return lines
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  const wide = await check('1440')
  // wide room shows the whole call
  expect(wide[0].text).toBe(`'carousel.path', path([[6, 3.4, -15], [-1.2, 0.6, -3.5], [-3, 0, 0.5], [-0.5, -0.6, 2.6, 1.343, -0.177, 0.289], [3.2, -0.8, 2.4]]))`)
  await page.setViewportSize({ width: 390, height: 844 })
  await check('390')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => ((globalThis as any).__MINI_EDITOR_SCALE__ = 1.5))
  await check('scale-1.5')
  expect(fs.readFileSync(FILE, 'utf8')).toBe(original)
})
