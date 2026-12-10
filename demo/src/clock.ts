// One clock for every animation in the demo. In film mode it advances a fixed 1/60 s per frame
// (or only when stepped), so a recording is identical frame for frame.
const params = new URLSearchParams(location.search)
export const FILM = params.get('film') === '1'
const MANUAL = params.get('step') === '1'

let t = 0
let last = performance.now()
// The film holds its clock at 0 until the first real frame is on screen (fonts and posters drawn),
// so frame 0 of a recording is already the hero shot, never a blank page.
let held = FILM

/** Start the film clock. Sets window.__filmReady: record from here. */
export function release() {
  if (!held) return
  held = false
  ;(window as any).__filmReady = true
}
const subs = new Set<(t: number) => void>()

export function now() {
  return t
}

function frame(ms: number) {
  t += ms
  ;(window as any).__filmT = t
  subs.forEach((f) => f(t))
}

if (!MANUAL) {
  const loop = (p: number) => {
    const dt = FILM ? 1000 / 60 : Math.min(50, p - last)
    last = p
    if (!held) frame(dt)
    requestAnimationFrame(loop)
  }
  requestAnimationFrame(loop)
}

/** Advance the clock by hand (film recording with ?film=1&step=1). */
;(window as any).__filmStep = (ms = 1000 / 60) => frame(ms)

export function onTick(f: (t: number) => void) {
  subs.add(f)
  return () => void subs.delete(f)
}
