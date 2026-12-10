import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

export function decimalsOf(step: number) {
  if (step >= 1) return 0
  return Math.min(4, Math.max(0, Math.ceil(-Math.log10(step) - 1e-9)))
}

export function roundTo(v: number, step: number) {
  const d = decimalsOf(step)
  return Number((Math.round(v / step) * step).toFixed(d))
}

/** The effective CSS zoom on an element (the overlay's --me-scale). Pointer deltas are in screen px; divide by this for CSS px. */
export const zoomOf = (el: Element | null | undefined): number => (el as any)?.currentCSSZoom || 1

export function guessRange(v: number, min?: number, max?: number): [number, number] {
  if (min !== undefined && max !== undefined) return [min, max]
  if (v >= 0 && v <= 1) return [min ?? 0, max ?? 1]
  const m = Math.max(1, Math.abs(v) * 2)
  const lo = min ?? (v < 0 ? -m : 0)
  const hi = max ?? m
  return [lo, hi]
}

export function guessStep(min: number, max: number) {
  const r = max - min
  return r <= 2 ? 0.01 : r <= 20 ? 0.1 : 1
}

/** Pointer drag with capture. Returns handlers to spread on an element. */
export function useDrag(o: {
  onStart?: (e: PointerEvent) => void | boolean
  onMove: (dx: number, dy: number, e: PointerEvent) => void
  onEnd?: (moved: boolean, e: PointerEvent) => void
}) {
  const st = useRef<{ x: number; y: number; lx: number; ly: number; moved: boolean; id: number } | null>(null)
  const ref = useRef(o)
  ref.current = o
  return {
    onPointerDown: (e: PointerEvent) => {
      if (e.button !== 0) return
      if (ref.current.onStart?.(e) === false) return
      ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
      st.current = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, moved: false, id: e.pointerId }
      e.preventDefault()
    },
    onPointerMove: (e: PointerEvent) => {
      const s = st.current
      if (!s || s.id !== e.pointerId) return
      if (!s.moved && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 3) return
      s.moved = true
      ref.current.onMove(e.clientX - s.lx, e.clientY - s.ly, e)
      s.lx = e.clientX
      s.ly = e.clientY
    },
    onPointerUp: (e: PointerEvent) => {
      const s = st.current
      if (!s || s.id !== e.pointerId) return
      st.current = null
      ref.current.onEnd?.(s.moved, e)
    },
    onPointerCancel: (e: PointerEvent) => {
      const s = st.current
      st.current = null
      if (s) ref.current.onEnd?.(s.moved, e)
    },
  }
}

/** Read a typed number: a unicode minus, a decimal comma, thousands commas, spaces and a unit suffix are all fine. NaN when there is no number. */
export function parseNumber(text: string): number {
  let t = text.trim().replace(/[\u2212\u2012\u2013\u2014]/g, '-').replace(/[\s_]/g, '')
  if (/^[-+]?\d{1,3}(,\d{3})+(\.\d*)?/.test(t)) t = t.replace(/,/g, '')
  else t = t.replace(',', '.')
  const m = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?/i.exec(t)
  return m ? Number(m[0]) : NaN
}

export interface BarProps {
  label: string
  value: number
  min?: number
  max?: number
  step?: number
  onChange: (v: number) => void
  onBegin?: () => void
  onEnd?: () => void
  className?: string
  suffix?: string
  ticks?: boolean
  head?: boolean
  /** Unbounded scrub: no fill, no click-to-jump, `range` units per bar width. */
  free?: boolean
  range?: number
  /** Native tooltip on the label (e.g. file:line). */
  labelTitle?: string
  /** Double-clicking the label calls this; without it the label resets to `def`. */
  onLabelDblClick?: () => void
  /** The saved value, for the label double-click reset. */
  def?: number
  children?: ComponentChildren
}

const DBL_MS = 400

/**
 * A full-width scrub bar. Drag past 3 px to scrub; click the value to type it; click the empty track to jump there;
 * double-click the label to reset. Focusable as a slider: arrows step (Shift x10), Home/End go to the bounds, Enter types.
 */
export function Bar(p: BarProps) {
  const [lo, hi] = p.free ? [0, p.range ?? 4] : guessRange(p.value, p.min, p.max)
  const step = p.step ?? guessStep(lo, hi)
  const d = decimalsOf(step)
  const el = useRef<HTMLDivElement>(null)
  const acc = useRef(p.value)
  const began = useRef(false)
  const lastLabel = useRef(-1e9)
  const typingRef = useRef(false)
  const [drag, setDrag] = useState(false)
  const [typing, setTypingState] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const shown = p.value.toFixed(d)
  // the panel re-renders once a frame: quick key repeats read the value they last wrote, not the last render
  const live = useRef(p.value)
  // follow the prop only when it changes: a re-render from elsewhere can still carry the value from before
  const prop = useRef(p.value)
  if (prop.current !== p.value) live.current = prop.current = p.value

  const bound = (v: number) => {
    if (p.min !== undefined) v = Math.max(p.min, v)
    if (p.max !== undefined) v = Math.min(p.max, v)
    return v
  }
  // one history step per discrete change
  const commit = (v: number) => {
    if (!Number.isFinite(v) || v === live.current) return
    live.current = v
    p.onBegin?.()
    p.onChange(v)
    p.onEnd?.()
  }
  const setTyping = (on: boolean) => {
    typingRef.current = on
    setTypingState(on)
  }
  const finish = (text: string | null) => {
    if (!typingRef.current) return
    setTyping(false)
    if (text === null || text.trim() === shown) return
    const v = parseNumber(text)
    if (!Number.isFinite(v)) return
    // integer steps stay integers; finer steps keep what was typed, to 4 places
    commit(bound(step >= 1 ? roundTo(v, step) : Number(v.toFixed(Math.max(d, 4)))))
  }
  useLayoutEffect(() => {
    if (!typing || !input.current) return
    input.current.focus({ preventScroll: true })
    input.current.select()
  }, [typing])
  const reset = () => {
    if (p.onLabelDblClick) p.onLabelDblClick()
    else if (p.def !== undefined) commit(p.def)
  }
  // Which part of the bar a point is over. The label and the value hug their text; the rest is track.
  const zoneAt = (x: number) => {
    const over = (sel: string, pad: number) => {
      const n = el.current?.querySelector(sel)
      if (!n) return false
      const r = n.getBoundingClientRect()
      return x >= r.left - pad && x <= r.right + pad
    }
    if (over(':scope > .mono', 6)) return 'value'
    if (over(':scope > .k', 4)) return 'label'
    return 'track'
  }

  const handlers = useDrag({
    onStart: (e) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return false
      el.current?.focus({ preventScroll: true })
      acc.current = p.value
    },
    onMove: (dx, _dy, e) => {
      if (!began.current) {
        began.current = true
        acc.current = p.value
        p.onBegin?.()
        setDrag(true)
      }
      // screen px, so a zoomed overlay scrubs at the same rate under the cursor
      const w = el.current!.getBoundingClientRect().width
      const k = e.shiftKey ? 0.1 : e.altKey ? 10 : 1
      acc.current += (dx / w) * (hi - lo) * k
      p.onChange(bound(roundTo(acc.current, step)))
    },
    onEnd: (_moved, e) => {
      if (began.current) {
        began.current = false
        setDrag(false)
        p.onEnd?.()
        return
      }
      if (e.type !== 'pointerup') return
      const zone = zoneAt(e.clientX)
      if (zone === 'value') return setTyping(true)
      if (zone === 'label') {
        if (e.timeStamp - lastLabel.current < DBL_MS) {
          lastLabel.current = -1e9
          reset()
        } else lastLabel.current = e.timeStamp
        return
      }
      if (!p.free) {
        const r = el.current!.getBoundingClientRect()
        commit(bound(roundTo(lo + clamp((e.clientX - r.left) / r.width, 0, 1) * (hi - lo), step)))
      }
    },
  })
  const onKeyDown = (e: KeyboardEvent) => {
    if (typingRef.current || e.metaKey || e.ctrlKey || e.altKey) return
    const big = e.shiftKey ? 10 : 1
    let v: number | null = null
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') v = live.current + step * big
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') v = live.current - step * big
    else if (e.key === 'Home' && p.min !== undefined) v = p.min
    else if (e.key === 'End' && p.max !== undefined) v = p.max
    else if (e.key === 'Enter' || e.key === 'F2') {
      e.preventDefault()
      e.stopPropagation()
      setTyping(true)
      return
    } else return
    e.preventDefault()
    e.stopPropagation()
    commit(bound(roundTo(v, step)))
  }
  const frac = clamp((p.value - lo) / (hi - lo || 1), 0, 1)
  const nTicks = p.ticks && step >= 1 && (hi - lo) / step <= 12 ? Math.round((hi - lo) / step) + 1 : 0
  return (
    <div
      ref={el}
      class={`bar ${p.head ? 'rowhead' : ''} ${p.className ?? ''}`}
      data-drag={drag}
      data-typing={typing}
      tabIndex={0}
      role="slider"
      aria-label={p.label}
      aria-valuemin={p.free ? p.min : lo}
      aria-valuemax={p.free ? p.max : hi}
      aria-valuenow={p.value}
      aria-valuetext={shown + (p.suffix ?? '')}
      onKeyDown={onKeyDown}
      {...handlers}
    >
      {!p.free && <div class="fill" style={{ width: `${frac * 100}%`, transition: drag ? 'none' : 'width var(--spring-ms) var(--spring)' }} />}
      {/* each tick sits where the fill ends at that value; the two at the ends would sit on the edges */}
      {nTicks > 2 && (
        <div class="ticks">
          {Array.from({ length: nTicks - 2 }, (_, i) => (
            <i key={i} style={{ left: `${((i + 1) / (nTicks - 1)) * 100}%` }} />
          ))}
        </div>
      )}
      {p.children}
      <span class="k" title={p.labelTitle}>
        {p.label}
      </span>
      {typing ? (
        <input
          ref={input}
          class="mono"
          inputMode="decimal"
          spellcheck={false}
          aria-label={p.label}
          defaultValue={shown}
          onBlur={(e) => finish((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter' || e.key === 'Escape') {
              e.preventDefault()
              finish(e.key === 'Enter' ? (e.target as HTMLInputElement).value : null)
              el.current?.focus({ preventScroll: true })
            }
          }}
        />
      ) : (
        <span class="mono">
          {shown}
          {p.suffix ?? ''}
        </span>
      )}
    </div>
  )
}

export function Seg<T extends string>(p: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div class="seg" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      {p.options.map(([v, l]) => (
        <button key={v} data-on={p.value === v} aria-pressed={p.value === v} onClick={() => p.onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  )
}

/** Canvas sized to its CSS box at device pixel ratio (times the overlay zoom, so it stays crisp when scaled).
 * Draws in CSS px of the canvas box; `dpr` is the backing pixels per CSS px. */
export function useCanvas(draw: (ctx: CanvasRenderingContext2D, w: number, h: number, dpr: number) => void, deps: unknown[]) {
  const ref = useRef<HTMLCanvasElement>(null)
  const size = useRef({ w: 0, h: 0 })
  const drawRef = useRef(draw)
  drawRef.current = draw
  const paint = () => {
    const c = ref.current
    if (!c) return
    const ctx = c.getContext('2d')!
    const dpr = Math.min(3, Math.min(2, window.devicePixelRatio || 1) * zoomOf(c))
    const { w, h } = size.current
    if (!w || !h) return
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr)
      c.height = Math.round(h * dpr)
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)
    drawRef.current(ctx, w, h, dpr)
  }
  useLayoutEffect(() => {
    const c = ref.current!
    const ro = new ResizeObserver((list) => {
      const box = list[list.length - 1]?.contentRect
      size.current = { w: box?.width ?? c.clientWidth, h: box?.height ?? c.clientHeight }
      paint()
    })
    // device pixels change with zoom too, even when the CSS box does not
    try {
      ro.observe(c, { box: 'device-pixel-content-box' })
    } catch {
      ro.observe(c)
    }
    return () => ro.disconnect()
  }, [])
  useEffect(paint, deps)
  return { ref, paint, size }
}

/** Read a CSS custom property from the overlay root (for canvas colours). */
export function cssVar(el: Element | null, name: string, fallback = '#000') {
  if (!el) return fallback
  return getComputedStyle(el).getPropertyValue(name).trim() || fallback
}

export const Icon = {
  undo: () => (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 4 3 6.5 5.5 9" /><path d="M3 6.5h6.25a3.25 3.25 0 0 1 0 6.5H7" /></svg>
  ),
  redo: () => (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M10.5 4 13 6.5 10.5 9" /><path d="M13 6.5H6.75a3.25 3.25 0 0 0 0 6.5H9" /></svg>
  ),
  close: () => (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" /></svg>
  ),
  moon: () => (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M13 9.5A5.5 5.5 0 0 1 6.5 3a5.5 5.5 0 1 0 6.5 6.5Z" /></svg>
  ),
  sun: () => (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="8" cy="8" r="2.75" /><path d="M8 1.75v1.5M8 12.75v1.5M1.75 8h1.5M12.75 8h1.5M3.6 3.6l1.05 1.05M11.35 11.35l1.05 1.05M3.6 12.4l1.05-1.05M11.35 4.65l1.05-1.05" /></svg>
  ),
  expand: () => (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 3H13v3.5M6.5 13H3V9.5M13 3 9 7M3 13l4-4" /></svg>
  ),
  play: () => (
    <svg viewBox="0 0 16 16" fill="currentColor"><path d="M5 3.5v9a.5.5 0 0 0 .77.42l7-4.5a.5.5 0 0 0 0-.84l-7-4.5A.5.5 0 0 0 5 3.5Z" /></svg>
  ),
  logo: () => (
    <svg class="glyph-logo" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2 12.5C5 12.5 5.5 3.5 8.5 3.5S12 9 14 9" /><circle cx="8.5" cy="3.5" r="1.6" fill="var(--bg)" /></svg>
  ),
  plus: () => (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M8 3.5v9M3.5 8h9" /></svg>
  ),
  view: () => (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 5.5v-2a1 1 0 0 1 1-1h2M10.5 2.5h2a1 1 0 0 1 1 1v2M13.5 10.5v2a1 1 0 0 1-1 1h-2M5.5 13.5h-2a1 1 0 0 1-1-1v-2" /><circle cx="8" cy="8" r="2" /></svg>
  ),
  pick: () => (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 13.5h-3a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v3" /><path d="m8 8 6.25 2.1-2.65 1.15-1.15 2.65Z" /></svg>
  ),
  copy: () => (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><rect x="5.5" y="5.5" width="8" height="8" rx="1.75" /><path d="M10.5 3.25A1.75 1.75 0 0 0 8.75 2.5h-5a1.25 1.25 0 0 0-1.25 1.25v5a1.75 1.75 0 0 0 .75 1.45" stroke-linecap="round" /></svg>
  ),
  minus: () => (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M3.5 8h9" /></svg>
  ),
}
