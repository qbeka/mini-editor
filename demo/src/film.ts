// ?film=1: a deterministic ~15 s script of the live tool, driven by the demo clock.
// Every step is keyed to clock time, so a frame-stepped recording is identical every run.
import type { RefObject } from 'react'
import { now, onTick } from './clock'
import type { CardHandle } from './scene/Card'
import { anchorOf, handleOf, pathHandles } from '@qbeka/mini-editor'

type Step = { at: number; dur: number; run: (k: number) => void; started?: boolean; done?: boolean }

const store = () => (window as any).__MINI_EDITOR__
const shadow = () => document.querySelector('mini-editor')?.shadowRoot ?? null
const q = (sel: string) => shadow()?.querySelector(sel) as HTMLElement | null
const centerOf = (el: Element | null, dx = 0, dy = 0): [number, number] => {
  if (!el) return [innerWidth / 2, innerHeight / 2]
  const r = el.getBoundingClientRect()
  return [r.left + r.width / 2 + dx, r.top + r.height / 2 + dy]
}
const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2)
const lerp = (a: number, b: number, k: number) => a + (b - a) * k
const project = (p: number[]): [number, number] => (window as any).__demoProject?.(p) ?? [innerWidth / 2, innerHeight / 2]

export const FILM_CAMERA = { position: [1, 1.1, 8], target: [1, 0.55, 0], fov: 35 }
// While editing in the scene the camera rises so the ground grid and the drop lines read.
const EDIT_CAMERA = { position: [3.3, 4.6, 11.2], target: [1.5, -0.1, -3.2], fov: 35 }
// After the cut each take is framed in its own half.
export const CUT_AFTER = { position: [-3.4, 1.8, 15], target: [-3.4, 0.4, 0], fov: 35 }
export const CUT_BEFORE = { position: [5.2, 1.8, 15], target: [5.2, 0.4, 0], fov: 35 }
const BEFORE_PATH = [[-2.8, 0, 0], [-1.3, 0, 0], [0.2, 0, 0], [1.7, 0, 0], [3.2, 0, 0], [4.7, 0, 0]]

export function runFilm({ card, beforeSrc, onCut, onSaved }: { card: RefObject<CardHandle | null>; beforeSrc: string; onCut?: () => void; onSaved?: (before: number[][], after: number[][]) => void }) {
  const s = store()
  if (!s) return
  const g = window as any
  g.__MINI_EDITOR_DRY_SOURCE__ = beforeSrc
  // What the source holds after tuning (read at load) is where the script ends up.
  const AFTER = {
    path: s.entries.get('carousel.path').saved as number[][],
    count: s.entries.get('carousel.count').saved as number,
    spring: s.entries.get('card.spring').saved,
    ease: s.entries.get('card.ease').saved as number[],
    radius: s.entries.get('card.radius').saved as number,
    tint: s.entries.get('card.tint').saved as string,
    camera: s.entries.get('carousel.camera').saved as typeof FILM_CAMERA,
  }
  const pathAfter = AFTER.path.length === BEFORE_PATH.length ? AFTER.path : BEFORE_PATH
  const lerpArr = (a: number[], b: number[], k: number) => a.map((v, i) => Number(lerp(v, b[i], k).toFixed(3)))
  s.rebase('carousel.camera', FILM_CAMERA)
  s.rebase('carousel.path', BEFORE_PATH)
  // only the path is tuned on camera: everything else already holds its saved value
  s.rebase('carousel.count', AFTER.count)
  s.rebase('carousel.speed', 0.015)
  s.rebase('card.spring', AFTER.spring)
  s.rebase('card.ease', AFTER.ease)
  s.rebase('card.radius', AFTER.radius)
  s.rebase('card.tint', AFTER.tint)
  const camTo = (a: typeof FILM_CAMERA, b: typeof FILM_CAMERA, k: number) =>
    s.rebase('carousel.camera', { position: lerpArr(a.position, b.position, k), target: lerpArr(a.target, b.target, k), fov: b.fov })

  // The film shows the saved lines as real multi-line source (SourceCard), so the overlay's strip stays hidden.
  const hide = document.createElement('style')
  hide.textContent = '.strip { display: none !important; }'
  shadow()?.appendChild(hide)

  // Cursor
  const cur = document.createElement('div')
  cur.className = 'film-cursor'
  cur.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M4 2.5v16.2l4.3-4.1 2.7 6.2 2.7-1.2-2.7-6.1h6z" fill="#111" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>`
  document.body.appendChild(cur)
  let cx = innerWidth * 0.62, cy = innerHeight * 0.62
  const place = (x: number, y: number) => {
    cx = Math.min(innerWidth - 6, Math.max(6, x))
    cy = Math.min(innerHeight - 6, Math.max(6, y))
    cur.style.transform = `translate3d(${cx - 3}px, ${cy - 2}px, 0)`
  }
  place(cx, cy)

  const steps: Step[] = []
  const add = (at: number, dur: number, run: (k: number) => void) => steps.push({ at, dur, run })
  const moveTo = (at: number, dur: number, target: () => [number, number]) => {
    let from: [number, number] = [0, 0], to: [number, number] = [0, 0]
    add(at, dur, (k) => {
      if (k === 0 || !from[0]) (from = [cx, cy]), (to = target())
      const e = ease(k)
      place(lerp(from[0], to[0], e), lerp(from[1], to[1], e))
    })
  }
  const press = (at: number, fn?: () => void) => {
    add(at, 0, () => cur.setAttribute('data-down', 'true'))
    add(at + 110, 0, () => {
      cur.setAttribute('data-down', 'false')
      fn?.()
    })
  }

  // 0. the hero: posters flowing, no UI. The cursor fades in on its way to the pill.
  cur.style.opacity = '0'
  cur.style.transition = 'opacity 200ms'
  add(650, 0, () => (cur.style.opacity = '1'))
  // 1. open the panel, open the path row, step into the scene
  moveTo(700, 420, () => centerOf(q('.pill')))
  press(1150, () => q('.pill')?.click())
  moveTo(1300, 330, () => centerOf(q('[data-id="carousel.path"] .rowhead'), -60))
  press(1660, () => q('[data-id="carousel.path"] .rowhead')?.click())
  moveTo(1800, 280, () => centerOf(q('[data-id="carousel.path"] button[aria-label="Edit in scene"]')))
  press(2120, () => q('[data-id="carousel.path"] button[aria-label="Edit in scene"]')?.click())
  // 2. in the scene: the posters step back, the ground comes up, the camera rises to read depth
  add(2250, 650, (k) => camTo(FILM_CAMERA, EDIT_CAMERA, ease(k)))
  // drag every anchor where it belongs while the posters keep flowing
  const A0 = 2950, AD = 640
  BEFORE_PATH.forEach((p0, i) => {
    const t0 = A0 + i * AD
    add(t0, 0, () => s.select('carousel.path', i))
    moveTo(t0, 200, () => {
      const [x, y] = project(anchorOf(s.entries.get('carousel.path').value[i]))
      return [x + 1, y + 1]
    })
    add(t0 + 210, 0, () => {
      cur.setAttribute('data-down', 'true')
      s.begin('carousel.path')
    })
    add(t0 + 220, 360, (k) => {
      const pts = (s.entries.get('carousel.path').value as number[][]).map((p) => p.slice())
      pts[i] = lerpArr(p0, anchorOf(pathAfter[i]), ease(k))
      s.set('carousel.path', pts)
      const [x, y] = project(pts[i])
      place(x + 1, y + 1)
    })
    add(t0 + 590, 0, () => {
      s.end()
      cur.setAttribute('data-down', 'false')
    })
  })
  // 3. pull a tangent handle: the curve swings wider
  const HI = pathAfter.findIndex((p) => p.length > 3)
  const T0 = A0 + BEFORE_PATH.length * AD + 40
  if (HI >= 0) {
    let h0: number[] = []
    add(T0, 0, () => s.select('carousel.path', HI))
    moveTo(T0 + 30, 300, () => {
      const v = s.entries.get('carousel.path').value as number[][]
      h0 = pathHandles(v)[HI]
      const a = anchorOf(v[HI])
      return project(a.map((x, d) => x + h0[d]))
    })
    add(T0 + 360, 0, () => {
      cur.setAttribute('data-down', 'true')
      s.begin('carousel.path')
    })
    add(T0 + 370, 620, (k) => {
      const pts = (s.entries.get('carousel.path').value as number[][]).map((p) => p.slice())
      const a = anchorOf(pts[HI])
      const h = lerpArr(h0, handleOf(pathAfter[HI])!, ease(k))
      pts[HI] = [...a, ...h]
      s.set('carousel.path', pts)
      place(...project(a.map((x, d) => x + h[d])))
    })
    add(T0 + 1000, 0, () => {
      s.end()
      cur.setAttribute('data-down', 'false')
    })
  }
  // 4. save from the scene bar: the changed numbers roll into the source strip
  const S0 = T0 + 1060
  moveTo(S0, 330, () => centerOf(q('.scenebar .btn:not(.ghost)')))
  press(S0 + 380, () => {
    ;(q('.scenebar .btn:not(.ghost)') as HTMLButtonElement | null)?.click()
    onSaved?.(BEFORE_PATH, (s.entries.get('carousel.path').value as number[][]).map((p) => p.slice()))
  })
  // 5. done: the posters come back on the new path, the camera settles, the panel closes
  moveTo(S0 + 560, 260, () => centerOf(q('.scenebar .btn.ghost')))
  press(S0 + 880, () => (q('.scenebar .btn.ghost') as HTMLButtonElement | null)?.click())
  add(S0 + 1000, 900, (k) => camTo(EDIT_CAMERA, AFTER.camera, ease(k)))
  add(S0 + 1000, 0, () => {
    s.select(null)
    ;(q('.panel button[aria-label="Close"]') as HTMLButtonElement | null)?.click()
    // the end card owns the corner: the pill steps out of frame
    hide.textContent += ' .pill { opacity: 0 !important; transition: opacity 200ms; }'
  })
  add(S0 + 1100, 0, () => (cur.style.opacity = '0'))
  // 6. hard cut: before and after side by side for the last 2.5 s, the strip held
  add(12500, 0, () => {
    s.rebase('carousel.camera', CUT_AFTER)
    onCut?.()
  })
  add(15000, 0, () => {
    g.__filmDone = true
  })

  const start = now()
  onTick((t) => {
    const el = t - start
    for (const st of steps) {
      if (st.done || el < st.at) continue
      const k = st.dur ? Math.min(1, (el - st.at) / st.dur) : 1
      if (!st.started) {
        st.started = true
        st.run(0)
      }
      st.run(k)
      if (k >= 1) st.done = true
    }
  })
}
