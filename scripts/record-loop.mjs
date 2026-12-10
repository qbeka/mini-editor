// Records the README loop from the running demo (pnpm dev, port 5173):
// the 15 s film (?film=1) followed by a 5 s drag-to-compare sweep on /demo/.
// Frames come from Chrome's screencast with their timestamps and are resampled to a constant 30 fps.
// The last 0.6 s crossfade into the film's first frame, so the loop restarts without a cut.
// Writes docs/loop.mp4 (H.264, film plus sweep) and docs/loop.gif (the film alone, under 3 MB). Needs ffmpeg.
import { chromium } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')
const BASE = process.env.DEMO_URL ?? 'http://localhost:5173'
const W = 1920, H = 1080, FPS = 30
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-editor-loop-'))

const browser = await chromium.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--use-angle=metal'],
})

/** Screencast a page while `run` drives it; returns [{ file, t }] with t in seconds. */
async function capture(name, url, run) {
  const page = await browser.newPage({ viewport: { width: W, height: H } })
  const errors = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(url)
  const cdp = await page.context().newCDPSession(page)
  const frames = []
  let recording = false
  cdp.on('Page.screencastFrame', async (f) => {
    await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {})
    if (!recording) return
    const file = path.join(tmp, `${name}-${String(frames.length).padStart(5, '0')}.jpg`)
    fs.writeFileSync(file, Buffer.from(f.data, 'base64'))
    frames.push({ file, t: f.metadata.timestamp })
  })
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: W, maxHeight: H, everyNthFrame: 1 })
  await run(page, () => (recording = true))
  await cdp.send('Page.stopScreencast')
  await page.close()
  if (errors.length) throw new Error(`${name}: console errors\n${errors.join('\n')}`)
  const t0 = frames[0].t
  return frames.map((f) => ({ file: f.file, t: f.t - t0 }))
}

const film = await capture('film', `${BASE}/demo/?film=1`, async (page, start) => {
  // start on the film's own first frame (after it rebased the scene and released the clock), not the page's first paint
  await page.waitForFunction(() => window.__filmReady === true, null, { polling: 'raf' })
  start()
  await page.waitForFunction(() => window.__filmDone === true, null, { timeout: 40_000, polling: 'raf' })
})

const sweep = await capture('sweep', `${BASE}/demo/`, async (page, start) => {
  await page.waitForTimeout(1500)
  const y = H * 0.42
  await page.mouse.move(W * 0.5, y)
  start()
  await page.waitForTimeout(250)
  await page.mouse.down()
  // ease the divider right, then left, then back to the middle
  const path = [0.5, 0.86, 0.14, 0.5]
  for (let s = 0; s < path.length - 1; s++) {
    for (let i = 1; i <= 50; i++) {
      const k = i / 50, e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2
      await page.mouse.move(W * (path[s] + (path[s + 1] - path[s]) * e), y)
      await page.waitForTimeout(1000 / 60 * 1.5)
    }
  }
  await page.mouse.up()
  await page.waitForTimeout(400)
})
await browser.close()

/** Resample timestamped frames to a constant frame rate as an ffconcat list. */
function resample(frames, seconds) {
  const out = []
  let j = 0
  for (let i = 0; i < Math.round(seconds * FPS); i++) {
    const t = i / FPS
    while (j + 1 < frames.length && frames[j + 1].t <= t) j++
    out.push(frames[j].file)
  }
  return out
}
const filmSec = Math.min(15, film[film.length - 1].t)
const list = [...resample(film, filmSec), ...resample(sweep, 20 - filmSec)]
const concat = path.join(tmp, 'list.txt')
fs.writeFileSync(concat, 'ffconcat version 1.0\n' + list.map((f) => `file '${f}'\nduration ${1 / FPS}`).join('\n') + '\n')

const docs = path.join(ROOT, 'docs')
const mp4 = path.join(docs, 'loop.mp4'), gif = path.join(docs, 'loop.gif')
const XF = 0.6, total = list.length / FPS
const raw = path.join(tmp, 'raw.mp4')
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', concat, '-r', String(FPS), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12', '-pix_fmt', 'yuv420p', '-an', raw])
// crossfade the tail into a still of the very first frame: last frame == first frame
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', raw, '-loop', '1', '-t', String(XF), '-r', String(FPS), '-i', list[0],
  '-filter_complex', `[1:v]scale=${W}:${H},format=yuv420p,fps=${FPS},settb=AVTB,setsar=1[s];[0:v]format=yuv420p,fps=${FPS},settb=AVTB,setsar=1[m];[m][s]xfade=transition=fade:duration=${XF}:offset=${(total - XF).toFixed(3)},trim=end=${total.toFixed(3)}[v]`,
  '-map', '[v]', '-r', String(FPS), '-c:v', 'libx264', '-preset', 'slow', '-crf', '27', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', mp4])
// The GIF is the film alone (the mp4 adds the compare sweep), with the same crossfade back to its first frame
const filmLoop = path.join(tmp, 'film-loop.mp4')
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', raw, '-loop', '1', '-t', String(XF), '-r', String(FPS), '-i', list[0],
  '-filter_complex', `[1:v]scale=${W}:${H},format=yuv420p,fps=${FPS},settb=AVTB,setsar=1[s];[0:v]trim=end=${filmSec.toFixed(3)},setpts=PTS-STARTPTS,format=yuv420p,fps=${FPS},settb=AVTB,setsar=1[m];[m][s]xfade=transition=fade:duration=${XF}:offset=${(filmSec - XF).toFixed(3)},trim=end=${filmSec.toFixed(3)}[v]`,
  '-map', '[v]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12', '-pix_fmt', 'yuv420p', '-an', filmLoop])
const gifArgs = (fps, w, colors) => ['-y', '-loglevel', 'error', '-i', filmLoop, '-vf', `fps=${fps},scale=${w}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`, '-loop', '0', gif]
// step down until the GIF fits in 3 MB
for (const [fps, w, colors] of [[10, 640, 64], [10, 560, 64], [8, 560, 96], [10, 480, 96], [8, 480, 96], [8, 480, 64], [6, 480, 64]]) {
  execFileSync('ffmpeg', gifArgs(fps, w, colors))
  if (fs.statSync(gif).size <= 3e6) { console.log(`gif ${fps} fps, ${w} px, ${colors} colours`); break }
}
fs.rmSync(tmp, { recursive: true, force: true })
console.log(`film ${film.length} frames over ${filmSec.toFixed(2)} s, sweep ${sweep.length} frames`)
for (const f of [mp4, gif]) console.log(path.relative(ROOT, f), (fs.statSync(f).size / 1e6).toFixed(2), 'MB')
