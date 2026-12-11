// The home page opens on the tool itself: the path editor in the live scene. The first visit in a tab
// plays it out with a cursor (open the panel, step into the scene, pull an anchor and let it go back,
// step out, then pick the card's title on the page), then hands over. Any real input stops it at once. ?tour=0 leaves the page closed.
import { anchorOf } from '@qbeka/mini-editor'

type V3 = number[]
const store = () => (window as any).__MINI_EDITOR__
const q = (sel: string) => document.querySelector('mini-editor')?.shadowRoot?.querySelector(sel) as HTMLElement | null
const project = (p: V3): [number, number] => (window as any).__demoProject?.(p) ?? [innerWidth / 2, innerHeight / 2]
const view = (pos: V3, target: V3) => (window as any).__demoView?.(pos, target)
const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2)
const lerp = (a: number, b: number, k: number) => a + (b - a) * k
const mix = (a: V3, b: V3, k: number) => a.map((v, i) => lerp(v, b[i], k))
const centerOf = (el: Element | null): [number, number] => {
  if (!el) return [innerWidth / 2, innerHeight / 2]
  const r = el.getBoundingClientRect()
  return [r.left + r.width / 2, r.top + r.height / 2]
}

// The camera rises while the path is edited so the ground grid and drop lines read.
const EDIT_VIEW = { position: [2.5, 4.6, 11.2], target: [0.7, -0.1, -3.2] }
const ROW = '[data-id="carousel.path"]'

export function startTour() {
  const params = new URLSearchParams(location.search)
  const w = window as any
  if (params.get('tour') === '0' || w.__demoTour) return
  w.__demoTour = true
  let seen = false
  try {
    seen = sessionStorage.getItem('mini-editor-demo:tour') === '1'
    sessionStorage.setItem('mini-editor-demo:tour', '1')
  } catch {}
  const still = seen || matchMedia('(prefers-reduced-motion: reduce)').matches
  const ready = () => store()?.entries.has('carousel.path') && (window as any).__carouselDrawn && (window as any).__demoView && q('.pill')
  const wait = () => (ready() ? (still ? openStill() : play()) : requestAnimationFrame(wait))
  requestAnimationFrame(wait)
}

/** Leaving the scene brings the tuned camera back. */
function followScene(home: () => { position: V3; target: V3 }) {
  const s = store()
  let raf = 0
  s.events.addEventListener('scene', (e: CustomEvent) => {
    cancelAnimationFrame(raf)
    const to = e.detail ? EDIT_VIEW : home()
    const from = (window as any).__demoView?.get?.()
    if (!from) return view(to.position, to.target)
    const t0 = performance.now()
    const ms = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 650
    const step = (t: number) => {
      const k = ease(Math.min(1, (t - t0) / ms))
      view(mix(from.position, to.position, k), mix(from.target, to.target, k))
      if (k < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
  })
}

function homeView() {
  const cam = store().entries.get('carousel.camera').value
  return { position: [...cam.position], target: [...cam.target] }
}

/** Open the panel, the path row and the scene, whatever state the overlay restored. */
function openStill() {
  followScene(homeView)
  const s = store()
  const t0 = performance.now()
  const step = () => {
    if (s.caps.scene === 'carousel.path' || performance.now() - t0 > 3000) return
    const pill = q('.pill')
    const btn = q(`${ROW} button[aria-label="Edit in scene"]`)
    if (pill && pill.dataset.open !== 'true') pill.click()
    else if (s.selected !== 'carousel.path') s.select('carousel.path', 0)
    // one click: the scene opens on the next render, a second click would close it again
    else if (btn) return btn.click()
    requestAnimationFrame(step)
  }
  step()
}

function play() {
  const s = store()
  const cur = document.createElement('div')
  cur.className = 'tour-cursor'
  cur.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M4 2.5v16.2l4.3-4.1 2.7 6.2 2.7-1.2-2.7-6.1h6z" fill="#111" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>`
  document.body.appendChild(cur)
  let cx = innerWidth * 0.7, cy = innerHeight * 0.72
  // while picking, the box follows the cursor as it would a real one
  let picking = false
  const point = (type: string) => dispatchEvent(new PointerEvent(type, { clientX: cx, clientY: cy, bubbles: true }))
  const place = (x: number, y: number) => {
    cx = x
    cy = y
    cur.style.transform = `translate3d(${x - 3}px, ${y - 2}px, 0)`
    if (picking) point('pointermove')
  }
  place(cx, cy)

  type Step = { at: number; dur: number; run: (k: number) => void; started?: boolean; done?: boolean }
  const steps: Step[] = []
  const add = (at: number, dur: number, run: (k: number) => void) => steps.push({ at, dur, run })
  const moveTo = (at: number, dur: number, target: () => [number, number]) => {
    let from: [number, number] = [0, 0], to: [number, number] = [0, 0]
    add(at, dur, (k) => {
      if (k === 0) (from = [cx, cy]), (to = target())
      const e = ease(k)
      place(lerp(from[0], to[0], e), lerp(from[1], to[1], e))
    })
  }
  const press = (at: number, fn: () => void) => {
    add(at, 0, () => cur.setAttribute('data-down', 'true'))
    add(at + 100, 0, () => {
      cur.setAttribute('data-down', 'false')
      fn()
    })
  }

  // The anchor nearest the middle of the screen gets pulled, then goes back where the source has it.
  let drag: { i: number; from: V3; to: V3; rest: number[][] } | null = null
  const pick = () => {
    const pts = (s.entries.get('carousel.path').value as number[][]).map((p) => p.slice())
    let i = 0, best = Infinity
    pts.forEach((p, j) => {
      const [x, y] = project(anchorOf(p))
      const d = Math.hypot(x - innerWidth / 2, y - innerHeight * 0.55)
      if (d < best) (best = d), (i = j)
    })
    const from = anchorOf(pts[i])
    drag = { i, from, to: [from[0] + 1.4, from[1] + 1.1, from[2] + 0.6], rest: pts }
    return project(from)
  }
  const pull = (a: V3, b: V3) => (k: number) => {
    if (!drag) return
    const pts = drag.rest.map((p) => p.slice())
    const p = mix(a, b, ease(k)).map((v) => Number(v.toFixed(3)))
    pts[drag.i] = [...p, ...pts[drag.i].slice(3)]
    s.set('carousel.path', pts)
    place(...project(p))
  }

  cur.style.opacity = '0'
  add(0, 0, () => (cur.style.opacity = '1'))
  moveTo(80, 420, () => centerOf(q('.pill')))
  press(540, () => q('.pill')?.click())
  moveTo(700, 320, () => centerOf(q(`${ROW} .rowhead`)))
  press(1060, () => q(`${ROW} .rowhead`)?.click())
  moveTo(1200, 280, () => centerOf(q(`${ROW} button[aria-label="Edit in scene"]`)))
  press(1520, () => q(`${ROW} button[aria-label="Edit in scene"]`)?.click())
  const home = homeView()
  add(1640, 700, (k) => view(mix(home.position, EDIT_VIEW.position, ease(k)), mix(home.target, EDIT_VIEW.target, ease(k))))
  moveTo(2400, 340, pick)
  add(2780, 0, () => {
    cur.setAttribute('data-down', 'true')
    s.select('carousel.path', drag!.i)
    s.begin('carousel.path')
  })
  add(2800, 820, (k) => pull(drag!.from, drag!.to)(k))
  add(3900, 820, (k) => pull(drag!.to, drag!.from)(k))
  add(4740, 0, () => {
    // back where it started, so end() records nothing and the file stays clean
    s.end()
    cur.setAttribute('data-down', 'false')
  })
  // Done brings the panel back, then Pick: any element on the page gets its own rows
  const DONE = '.scenebar .btn.ghost'
  const PICK = 'button[aria-label="Pick an element"]'
  moveTo(4800, 380, () => centerOf(q(DONE)))
  press(5220, () => q(DONE)?.click())
  add(5340, 650, (k) => view(mix(EDIT_VIEW.position, home.position, ease(k)), mix(EDIT_VIEW.target, home.target, ease(k))))
  moveTo(5420, 420, () => centerOf(q(PICK)))
  press(5880, () => {
    q(PICK)?.click()
    picking = true
  })
  moveTo(6040, 480, () => centerOf(document.querySelector('.card .t')))
  press(6720, () => {
    point('pointerdown')
    picking = false
  })
  moveTo(6900, 360, () => [cx + 60, cy + 40])
  add(7000, 0, () => (cur.style.opacity = '0'))
  add(7400, 0, () => {
    // never leave pick mode on, whatever the press landed on
    const btn = q(PICK)
    if (btn?.getAttribute('aria-pressed') === 'true') btn.click()
    stop(false)
  })

  let raf = 0
  let finished = false
  const stop = (interrupted: boolean) => {
    if (finished) return
    finished = true
    cancelAnimationFrame(raf)
    removeEventListener('pointerdown', onInput, true)
    removeEventListener('keydown', onInput, true)
    removeEventListener('wheel', onInput, true)
    cur.remove()
    if (interrupted && drag) {
      s.set('carousel.path', drag.rest)
      s.end()
    }
    followScene(homeView)
  }
  const onInput = (e: Event) => e.isTrusted && stop(true)
  addEventListener('pointerdown', onInput, true)
  addEventListener('keydown', onInput, true)
  addEventListener('wheel', onInput, true)

  const t0 = performance.now()
  const tick = (t: number) => {
    const el = t - t0
    for (const st of steps) {
      if (finished) return
      if (st.done || el < st.at) continue
      const k = st.dur ? Math.min(1, (el - st.at) / st.dur) : 1
      if (!st.started) {
        st.started = true
        st.run(0)
      }
      st.run(k)
      if (k >= 1) st.done = true
    }
    if (!finished) raf = requestAnimationFrame(tick)
  }
  raf = requestAnimationFrame(tick)
}
