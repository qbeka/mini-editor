import { createPortal } from 'preact/compat'
import { useEffect, useRef, useState } from 'preact/hooks'
import { Bar, useDrag } from '../ui'
import type { EditorProps } from './types'

const LABELS: Record<string, string> = { width: 'Width', height: 'Height', padding: 'Padding', borderRadius: 'Radius', gap: 'Gap' }
const MAX: Record<string, number> = { width: 1200, height: 900, padding: 96, borderRadius: 64, gap: 64 }

const padOf = (v: any): number => (Array.isArray(v) ? v[0] : v ?? 0)

/** The tuned size as code holds it, e.g. "width 420". The panel and the on-element tag both show this. */
export function boxSize(b: Record<string, any>): string {
  const w = b?.width, h = b?.height
  if (w != null && h != null) return `${Math.round(w)}×${Math.round(h)}`
  if (w != null) return `width ${Math.round(w)}`
  if (h != null) return `height ${Math.round(h)}`
  return 'auto'
}

const borderBox = (r: DOMRect) => `${Math.round(r.width)}×${Math.round(r.height)}`

const find = (id: string) => document.querySelector<HTMLElement>(`[data-tune="${CSS.escape(id)}"]`)

/** The real element tagged data-tune="id" and its rect, followed every frame. Found on the first render so the drawer never flashes the fallback. */
function useElementRect(id: string) {
  const el = useRef<HTMLElement | null>(null)
  const [rect, setRect] = useState<DOMRect | null>(() => {
    el.current = find(id)
    return el.current?.getBoundingClientRect() ?? null
  })
  useEffect(() => {
    let raf = 0
    const tick = () => {
      el.current = find(id)
      const r = el.current?.getBoundingClientRect() ?? null
      setRect((prev) => (prev && r && prev.x === r.x && prev.y === r.y && prev.width === r.width && prev.height === r.height ? prev : r))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [id])
  return { rect, el }
}

export function BoxEditor(p: EditorProps) {
  const b = p.value as Record<string, any>
  const keys = Object.keys(b).filter((k) => k in LABELS)
  const sv = (p.entry.saved ?? {}) as Record<string, any>
  const { rect, el } = useElementRect(p.entry.id)
  return (
    <>
      {/* the element itself shows the box; the diagram is only the fallback */}
      {!rect && <BoxDiagram {...p} rect={null} />}
      {keys.map((k) =>
        Array.isArray(b[k]) ? (
          <div class={b[k].length === 2 ? 'grid2' : 'grid4'} key={k}>
            {b[k].map((v: number, i: number) => (
              <Bar key={i} label={b[k].length === 2 ? ['Pad Y', 'Pad X'][i] : ['T', 'R', 'B', 'L'][i]} def={Array.isArray(sv[k]) ? sv[k][i] : undefined} value={v} min={0} max={MAX[k]} step={1} onBegin={p.begin} onEnd={p.end} onChange={(nv) => p.set({ ...b, [k]: b[k].map((x: number, j: number) => (j === i ? nv : x)) })} />
            ))}
          </div>
        ) : (
          <Bar key={k} label={LABELS[k]} def={typeof sv[k] === 'number' ? sv[k] : undefined} value={b[k]} min={0} max={Math.max(MAX[k], b[k] * 1.5)} step={1} onBegin={p.begin} onEnd={p.end} onChange={(v) => p.set({ ...b, [k]: v })} />
        ),
      )}
      {rect && el.current && <ElementHandles {...p} rect={rect} el={el.current} />}
    </>
  )
}

function BoxDiagram(p: EditorProps & { rect: DOMRect | null }) {
  const b = p.value
  const W = 264, H = 118
  const w0 = b.width ?? p.rect?.width ?? 240, h0 = b.height ?? p.rect?.height ?? 140
  const k = Math.min((W - 24) / w0, (H - 20) / h0)
  const w = w0 * k, h = h0 * k
  const x = (W - w) / 2, y = (H - h) / 2
  const pad = padOf(b.padding) * k
  const r = Math.min((b.borderRadius ?? 0) * k, w / 2, h / 2)
  const cy = y + h / 2
  return (
    <svg class="canvas" viewBox={`0 0 ${W} ${H}`} style={{ height: H }}>
      <defs>
        <pattern id="me-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="6" stroke="var(--accent)" stroke-opacity="0.25" stroke-width="2" />
        </pattern>
      </defs>
      <rect x={x} y={y} width={w} height={h} rx={r} fill="url(#me-hatch)" stroke="var(--text)" stroke-width="1.25" />
      {pad > 0 && <rect x={x + pad} y={y + pad} width={Math.max(0, w - 2 * pad)} height={Math.max(0, h - 2 * pad)} rx={Math.max(0, r - pad)} fill="var(--bg)" stroke="var(--line-hi)" stroke-dasharray="2 2" />}
      <text x={W / 2} y={p.rect ? cy - 2 : cy + 3.5} text-anchor="middle" font-size="10" fill="var(--text)" font-family="var(--mono)">
        {boxSize(b)}
      </text>
      {p.rect && (
        <text x={W / 2} y={cy + 11} text-anchor="middle" font-size="10" fill="var(--muted)" font-family="var(--mono)">
          {borderBox(p.rect)}
        </text>
      )}
    </svg>
  )
}

const DIAG = 1 - Math.SQRT1_2 // where a corner arc of radius r crosses the diagonal: r * DIAG in from both edges

/** Handles drawn on the real element tagged data-tune="id". Every drag maps the pointer's total travel onto the value it started from, so the handle stays under the cursor. */
function ElementHandles(p: EditorProps & { rect: DOMRect; el: HTMLElement }) {
  const rect = p.rect
  const b = p.value
  const live = useRef(b)
  live.current = b
  const rectRef = useRef(rect)
  rectRef.current = rect
  const elRef = useRef(p.el)
  elRef.current = p.el
  const start = useRef({ x: 0, y: 0, sx: 1, sy: 1, w: 0, h: 0, p: 0, r: 0 })
  const mk = (fn: (dx: number, dy: number) => Record<string, any>) =>
    useDrag({
      onStart: (e) => {
        const r = rectRef.current, el = elRef.current, v = live.current
        // the element's own CSS scale, if any: rect is in screen px, the value is in CSS px
        const sx = r.width / (el.offsetWidth || r.width) || 1
        const sy = r.height / (el.offsetHeight || r.height) || 1
        start.current = { x: e.clientX, y: e.clientY, sx, sy, w: v.width ?? el.offsetWidth, h: v.height ?? el.offsetHeight, p: padOf(v.padding), r: Math.min(v.borderRadius ?? 0, el.offsetWidth / 2, el.offsetHeight / 2) }
        p.begin()
      },
      onMove: (_dx, _dy, e) => {
        const s = start.current
        p.set({ ...live.current, ...fn((e.clientX - s.x) / s.sx, (e.clientY - s.y) / s.sy) })
      },
      onEnd: () => p.end(),
    })
  const dw = mk((dx) => ({ width: Math.max(0, Math.round(start.current.w + dx)) }))
  const dh = mk((_dx, dy) => ({ height: Math.max(0, Math.round(start.current.h + dy)) }))
  const dp = mk((_dx, dy) => {
    const nv = Math.max(0, Math.round(start.current.p + dy))
    return { padding: Array.isArray(live.current.padding) ? live.current.padding.map(() => nv) : nv }
  })
  // the handle moves r * DIAG along both axes, so the drag on the diagonal maps back through DIAG
  const dr = mk((dx, dy) => ({ borderRadius: Math.max(0, Math.round(start.current.r + (dx + dy) / 2 / DIAG)) }))
  const sx = rect.width / (p.el.offsetWidth || rect.width) || 1
  const sy = rect.height / (p.el.offsetHeight || rect.height) || 1
  const pad = padOf(b.padding) * sy
  const rad = Math.min(b.borderRadius ?? 0, p.el.offsetWidth / 2, p.el.offsetHeight / 2)
  return createPortal(
    <div class="boxlayer">
      <div class="outline" style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height, borderRadius: `${rad * sx}px / ${rad * sy}px` }} />
      {pad > 0 && (
        <>
          <div class="pad" style={{ left: rect.left, top: rect.top, width: rect.width, height: pad }} />
          <div class="pad" style={{ left: rect.left, top: rect.bottom - pad, width: rect.width, height: pad }} />
        </>
      )}
      <div class="tag" style={{ left: Math.min(Math.max(4, rect.left), window.innerWidth - 150), top: Math.max(26, rect.top) }}>
        {boxSize(b)}
        <span>{borderBox(rect)}</span>
      </div>
      {'width' in b && <div class="h edge-x" style={{ left: rect.right, top: rect.top + rect.height / 2 }} {...dw} />}
      {'height' in b && <div class="h edge-y" style={{ left: rect.left + rect.width / 2, top: rect.bottom }} {...dh} />}
      {'padding' in b && <div class="h padh" style={{ left: rect.left + rect.width / 2, top: rect.top + pad }} {...dp} />}
      {'borderRadius' in b && <div class="h rad" style={{ left: rect.left + rad * DIAG * sx, top: rect.top + rad * DIAG * sy }} {...dr} />}
    </div>,
    p.root,
  )
}
