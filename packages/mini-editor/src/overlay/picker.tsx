// Pick mode on the page: a box follows the element under the cursor, a click picks it. The page never
// sees the click. Esc leaves. Outside pick mode the box marks the element whose rows are in focus.
import { useEffect, useRef, useState } from 'preact/hooks'
import { labelOf } from './pick'

const host = () => document.querySelector('mini-editor')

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

  useEffect(() => {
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
    const move = (e: PointerEvent) => setHover(under(e))
    const down = (e: PointerEvent) => {
      const el = under(e)
      if (!el) return
      swallow(e)
      // the click that follows this press belongs to the pick too
      addEventListener('click', swallow, { capture: true, once: true })
      setTimeout(() => removeEventListener('click', swallow, true), 600)
      live.current.onPick(el)
    }
    const key = (e: KeyboardEvent) => {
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
