// Pick mode on the page: a box follows the element under the cursor, a click picks it. The page never
// sees the click. ArrowUp moves the box to the parent, ArrowDown back down (or to the first child), Enter
// picks the boxed element. Esc leaves. Outside pick mode the box marks the element whose rows are in focus.
import { useEffect, useRef, useState } from 'preact/hooks'
import { labelOf } from './pick'

const host = () => document.querySelector('mini-editor')

const usable = (el: Element | null) => !!el && el !== document.body && el !== document.documentElement && el !== host()

/** The parent to pick, or a child: back down the way ArrowUp came, else the first child that has a box. */
export function step(el: Element, dir: 'up' | 'down', trail: Element[]): Element | null {
  if (dir === 'up') return usable(el.parentElement) ? el.parentElement : null
  const back = trail[trail.length - 1]
  if (back && back.parentElement === el) return back
  for (const c of el.children) {
    const r = c.getBoundingClientRect()
    if (r.width > 0 && r.height > 0) return c
  }
  return null
}

function under(e: MouseEvent): Element | null {
  const h = host()
  if (h && e.composedPath().includes(h)) return null
  const el = document.elementFromPoint(e.clientX, e.clientY)
  if (!el || el === h || el === document.documentElement || el === document.body) return null
  return el
}

export function Picker(p: { picking: boolean; show: Element | null; onPick: (el: Element) => void; onCancel: () => void }) {
  const [hover, setHover] = useState<Element | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const tag = useRef<HTMLSpanElement>(null)
  const target = p.picking ? hover : p.show
  const live = useRef(p)
  live.current = p
  const hoverRef = useRef<Element | null>(null)
  hoverRef.current = hover
  // where ArrowUp came from, so ArrowDown retraces it
  const trail = useRef<Element[]>([])

  useEffect(() => {
    trail.current = []
    if (!p.picking) return setHover(null)
    // the page's own cursors would hide that a click picks
    const cursor = document.createElement('style')
    cursor.textContent = '*, *::before, *::after { cursor: crosshair !important; }'
    document.head.appendChild(cursor)
    const swallow = (e: Event) => {
      if (host() && e.composedPath().includes(host()!)) return
      e.preventDefault()
      e.stopPropagation()
    }
    const move = (e: PointerEvent) => {
      const el = under(e)
      // after ArrowUp the box holds an ancestor; moving inside it keeps that choice
      if (el && trail.current.length && hoverRef.current?.contains(el)) return
      trail.current = []
      setHover(el)
    }
    const down = (e: PointerEvent) => {
      let el = under(e)
      if (!el) return
      if (hoverRef.current?.contains(el)) el = hoverRef.current
      trail.current = []
      swallow(e)
      // the click that follows this press belongs to the pick too
      addEventListener('click', swallow, { capture: true, once: true })
      setTimeout(() => removeEventListener('click', swallow, true), 600)
      live.current.onPick(el)
    }
    const key = (e: KeyboardEvent) => {
      const cur = hoverRef.current
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && cur) {
        e.preventDefault()
        e.stopPropagation()
        const next = step(cur, e.key === 'ArrowUp' ? 'up' : 'down', trail.current)
        if (!next) return
        if (e.key === 'ArrowUp') trail.current.push(cur)
        else if (trail.current[trail.current.length - 1] === next) trail.current.pop()
        setHover(next)
        return
      }
      if (e.key === 'Enter' && cur) {
        e.preventDefault()
        e.stopPropagation()
        trail.current = []
        live.current.onPick(cur)
        return
      }
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      live.current.onCancel()
    }
    addEventListener('pointermove', move, true)
    addEventListener('pointerdown', down, true)
    for (const t of ['mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu']) addEventListener(t, swallow, true)
    addEventListener('keydown', key, true)
    return () => {
      cursor.remove()
      removeEventListener('pointermove', move, true)
      removeEventListener('pointerdown', down, true)
      for (const t of ['mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu']) removeEventListener(t, swallow, true)
      removeEventListener('keydown', key, true)
    }
  }, [p.picking])

  // follow the element every frame: tuning its padding or font size moves it
  useEffect(() => {
    if (!target) return
    let raf = 0
    const place = () => {
      const b = box.current
      if (b && target.isConnected) {
        const r = target.getBoundingClientRect()
        b.style.transform = `translate(${r.left}px, ${r.top}px)`
        b.style.width = `${r.width}px`
        b.style.height = `${r.height}px`
        if (tag.current) tag.current.textContent = `${labelOf(target)}  ${Math.round(r.width)}×${Math.round(r.height)}`
        b.dataset.flip = String(r.top < 26)
        // a full-page stage or canvas: an outline only, a fill would tint the whole page
        b.dataset.big = String(r.width * r.height > innerWidth * innerHeight * 0.6)
      }
      raf = requestAnimationFrame(place)
    }
    place()
    return () => cancelAnimationFrame(raf)
  }, [target])

  if (!target) return null
  return (
    <div ref={box} class="pickbox" data-picking={p.picking} aria-hidden="true">
      {p.picking && <span ref={tag} class="picktag mono" />}
    </div>
  )
}
