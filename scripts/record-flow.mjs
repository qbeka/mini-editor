// Records the README loop: install, init and dev in a terminal, then Alt+P, pick the title, tune it, and
// Cmd+S writing the stylesheet. Everything on screen is real: the script copies scripts/flow/app to a temp
// folder, installs cdn/mini-editor.tgz (the file the README's install line points at), runs init and Vite,
// and shows their actual output. Frames come from Chrome's screencast, resampled to 30 fps, and the tail
// crossfades into the first frame so the loop has no cut.
// Writes docs/flow.mp4 and docs/flow.gif (under 3 MB). Needs npm, network for the template's own
// dependencies, and ffmpeg. Run `pnpm pack:cdn` first so the tarball is current.
import { chromium } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')
const W = 1280, H = 800, FPS = 30, PORT = 47310
const URL_LINE = 'npm i -D https://raw.githubusercontent.com/qbeka/mini-editor/main/cdn/mini-editor.tgz'
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-editor-flow-'))
const app = path.join(tmp, 'field-notes')
fs.cpSync(path.join(ROOT, 'scripts/flow/app'), app, { recursive: true })
fs.mkdirSync(path.join(app, 'public'))
fs.copyFileSync(path.join(ROOT, 'scripts/flow/stage.html'), path.join(app, 'public/stage.html'))

const plainText = (s) => s.replace(/\x1b\[[0-9;]*m/g, '')
const sh = (cmd, args) => plainText(execFileSync(cmd, args, { cwd: app, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } }))

console.log('installing the template')
sh('npm', ['install', '--no-audit', '--no-fund', '--loglevel', 'error'])
const installOut = sh('npm', ['i', '-D', path.join(ROOT, 'cdn/mini-editor.tgz'), '--no-fund'])
const added = installOut.split('\n').filter((l) => /^(added|changed|up to date)/.test(l.trim()))
const initOut = sh('npx', ['mini-editor', 'init']).trimEnd().split('\n')

const vite = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: app, env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } })
let viteOut = ''
vite.stdout.on('data', (d) => (viteOut += plainText(String(d))))
for (let i = 0; i < 200 && !/Local:/.test(viteOut); i++) await new Promise((r) => setTimeout(r, 100))
const viteLines = viteOut.split('\n').map((l) => l.trimEnd()).filter((l) => /VITE|Local:/.test(l)).map((l) => l.trim())
const BASE = `http://localhost:${PORT}`

const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' })
const page = await browser.newPage({ viewport: { width: W, height: H } })
const errors = []
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(e.message))
await page.goto(`${BASE}/stage.html`)
const cdp = await page.context().newCDPSession(page)
const frames = []
cdp.on('Page.screencastFrame', async (f) => {
  await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {})
  const file = path.join(tmp, `f-${String(frames.length).padStart(5, '0')}.jpg`)
  fs.writeFileSync(file, Buffer.from(f.data, 'base64'))
  frames.push({ file, t: f.metadata.timestamp })
})
const stage = (fn, ...a) => page.evaluate(([fn, a]) => window.stage[fn](...a), [fn, a])
const wait = (ms) => page.waitForTimeout(ms)

// the cursor drawn on the stage and the real mouse move together
let cx = W * 0.62, cy = H * 0.78
const ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2)
async function move(x, y, ms, down = false) {
  const x0 = cx, y0 = cy, n = Math.max(1, Math.round(ms / 16))
  for (let i = 1; i <= n; i++) {
    const e = ease(i / n)
    cx = x0 + (x - x0) * e
    cy = y0 + (y - y0) * e
    await page.mouse.move(cx, cy)
    await stage('cursor', cx, cy, down)
    await wait(8)
  }
}
async function click() {
  await stage('cursor', cx, cy, true)
  await page.mouse.down()
  await wait(90)
  await page.mouse.up()
  await stage('cursor', cx, cy, false)
}
async function drag(dx, ms) {
  await stage('cursor', cx, cy, true)
  await page.mouse.down()
  await move(cx + dx, cy, ms, true)
  await page.mouse.up()
  await stage('cursor', cx, cy, false)
}
async function key(labels, combo) {
  await stage('key', labels)
  await wait(220)
  await page.keyboard.press(combo)
  await wait(520)
  await stage('key', null)
}

await page.waitForTimeout(400)
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: W, maxHeight: H, everyNthFrame: 1 })
await wait(500)
await stage('type', URL_LINE, 1300)
await wait(250)
await stage('print', added)
await wait(450)
await stage('type', 'npx mini-editor init', 650)
await wait(200)
await stage('print', initOut)
await wait(700)
await stage('type', 'npm run dev', 450)
await wait(250)
await stage('print', viteLines)
await stage('web', `${BASE}/`, `localhost:${PORT}`)
const frame = page.frames().find((f) => f.url() === `${BASE}/`)
await frame.waitForSelector('mini-editor', { state: 'attached' })
await wait(900)
await stage('show', 'web')
await wait(700)
// focus the app's document so keys reach it
await page.locator('#app').focus()
await frame.evaluate(() => window.focus())
const at = async (sel, fx = 0.5, fy = 0.5) => {
  const b = await frame.locator(sel).first().boundingBox()
  // boxes inside the iframe come back in page coordinates already
  return [b.x + b.width * fx, b.y + b.height * fy]
}
await key(['⌥', 'P'], 'Alt+KeyP')
await move(...(await at('.lede', 0.4)), 520)
await wait(380)
await move(...(await at('.title', 0.3)), 380)
await wait(420)
await click()
await wait(700)
const row = async (prop) => {
  const b = await frame.locator(`mini-editor [data-id="h1.title.${prop}"] .bar`).boundingBox()
  return [b.x + b.width * 0.42, b.y + b.height / 2]
}
await move(...(await row('font-size')), 620)
await wait(200)
await drag(34, 800)
await wait(300)
await move(...(await row('letter-spacing')), 360)
await wait(160)
await drag(-14, 600)
await wait(500)
await key(['⌘', 'S'], 'Meta+s')
// the panel has nothing left unsaved once both edits are in the stylesheet
await frame.waitForFunction(() => window.__MINI_EDITOR__.dirty().length === 0, null, { timeout: 8000 })
await move(cx + 40, cy + 70, 500)
await wait(1800)
// back in the terminal, the line Save wrote
const titleLine = fs.readFileSync(path.join(app, 'src/style.css'), 'utf8').split('\n').filter((l) => l.includes('title'))
await stage('show', 'term')
await wait(450)
await stage('type', 'grep title src/style.css', 600)
await stage('print', titleLine)
await wait(2400)
// a still screen sends no frames, so the end comes from the clock (screencast timestamps are epoch seconds)
const stopAt = Date.now() / 1000
await cdp.send('Page.stopScreencast')
await browser.close()
vite.kill()
if (errors.length) throw new Error(`console errors\n${errors.join('\n')}`)
const css = fs.readFileSync(path.join(app, 'src/style.css'), 'utf8')
const saved = css.split('\n').find((l) => l.startsWith('.title'))
if (saved.includes('font-size: 32px') || saved.includes('-0.01em')) throw new Error('the stylesheet did not change: ' + saved)
console.log('saved:', saved)

// resample to a constant frame rate
const t0 = frames[0].t
const timed = frames.map((f) => ({ file: f.file, t: f.t - t0 }))
const seconds = stopAt - t0
const list = []
for (let i = 0, j = 0; i < Math.round(seconds * FPS); i++) {
  while (j + 1 < timed.length && timed[j + 1].t <= i / FPS) j++
  list.push(timed[j].file)
}
const concat = path.join(tmp, 'list.txt')
fs.writeFileSync(concat, 'ffconcat version 1.0\n' + list.map((f) => `file '${f}'\nduration ${1 / FPS}`).join('\n') + '\n')
const docs = path.join(ROOT, 'docs')
const mp4 = path.join(docs, 'flow.mp4'), gif = path.join(docs, 'flow.gif')
const raw = path.join(tmp, 'raw.mp4'), XF = 0.6, total = list.length / FPS
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', concat, '-r', String(FPS), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12', '-pix_fmt', 'yuv420p', '-an', raw])
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', raw, '-loop', '1', '-t', String(XF), '-r', String(FPS), '-i', list[0],
  '-filter_complex', `[1:v]scale=${W}:${H},format=yuv420p,fps=${FPS},settb=AVTB,setsar=1[s];[0:v]format=yuv420p,fps=${FPS},settb=AVTB,setsar=1[m];[m][s]xfade=transition=fade:duration=${XF}:offset=${(total - XF).toFixed(3)},trim=end=${total.toFixed(3)}[v]`,
  '-map', '[v]', '-r', String(FPS), '-c:v', 'libx264', '-preset', 'slow', '-crf', '24', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', mp4])
const gifArgs = (fps, w, colors) => ['-y', '-loglevel', 'error', '-i', mp4, '-vf', `fps=${fps},scale=${w}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`, '-loop', '0', gif]
for (const [fps, w, colors] of [[15, 800, 96], [12, 800, 96], [12, 720, 96], [10, 720, 64], [10, 640, 64], [8, 640, 64]]) {
  execFileSync('ffmpeg', gifArgs(fps, w, colors))
  if (fs.statSync(gif).size <= 3e6) { console.log(`gif ${fps} fps, ${w} px, ${colors} colours`); break }
}
fs.rmSync(tmp, { recursive: true, force: true })
console.log(`${frames.length} frames over ${seconds.toFixed(2)} s`)
for (const f of [mp4, gif]) console.log(path.relative(ROOT, f), (fs.statSync(f).size / 1e6).toFixed(2), 'MB')
