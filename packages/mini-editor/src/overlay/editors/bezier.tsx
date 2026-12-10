import { useEffect, useRef } from 'preact/hooks'
import { bezierAt } from '../motion'
import { clamp, useDrag } from '../ui'
import { nums, VecFields } from './basic'
import type { EditorProps } from './types'
import { plain } from '../../kinds'

const PRESETS: [string, number[]][] = [
  ['ease', [0.25, 0.1, 0.25, 1]],
  ['out', [0.16, 1, 0.3, 1]],
  ['in-out', [0.65, 0, 0.35, 1]],
  ['snap', [0.2, 0.8, 0.2, 1]],
  ['back', [0.34, 1.56, 0.64, 1]],
]

const W = 276, H = 180, PAD_X = 20, PAD_Y = 40

export function BezierEditor(p: EditorProps) {
  const b: number[] = p.value
  const svg = useRef<SVGSVGElement>(null)
  const which = useRef(0)
  const gx = (x: number) => PAD_X + x * (W - 2 * PAD_X)
  const gy = (y: number) => H - PAD_Y - y * (H - 2 * PAD_Y)
  const drag = useDrag({
    onStart: (e) => {
      const t = e.target as Element
      const h = t.getAttribute('data-h')
      if (!h) return false
      ;(t as SVGElement).focus({ preventScroll: true })
      which.current = +h
      p.begin()
    },
    onMove: (_dx, _dy, e) => {
      // screen px to viewBox units: the viewBox is fitted (meet) and centred in the box, at any zoom
      const r = svg.current!.getBoundingClientRect()
      const k = Math.min(r.width / W, r.height / H)
      const vx = (e.clientX - r.left - (r.width - W * k) / 2) / k
      const vy = (e.clientY - r.top - (r.height - H * k) / 2) / k
      const x = clamp((vx - PAD_X) / (W - 2 * PAD_X), 0, 1)
      const y = clamp((H - PAD_Y - vy) / (H - 2 * PAD_Y), -0.6, 1.6)
      const next = b.slice()
      const i = which.current * 2
      next[i] = Number(x.toFixed(3))
      next[i + 1] = Number(y.toFixed(3))
      p.set(next)
    },
    onEnd: () => p.end(),
  })
  // Arrow keys nudge a focused handle by 0.01 (Shift x10), one history step each.
  // the panel re-renders once a frame: keys read the store's live value, not the last render
  const onKey = (e: KeyboardEvent, h: number) => {
    const b: number[] = plain(p.entry.value)
    const k = e.shiftKey ? 0.1 : 0.01
    const dx = e.key === 'ArrowRight' ? k : e.key === 'ArrowLeft' ? -k : 0
    const dy = e.key === 'ArrowUp' ? k : e.key === 'ArrowDown' ? -k : 0
    if (!dx && !dy) return
    e.preventDefault()
    e.stopPropagation()
    const next = b.slice()
    next[h * 2] = Number(clamp(b[h * 2] + dx, 0, 1).toFixed(3))
    next[h * 2 + 1] = Number(clamp(b[h * 2 + 1] + dy, -0.6, 1.6).toFixed(3))
    p.begin()
    p.set(next)
    p.end()
  }
  const d = `M${gx(0)},${gy(0)} C${gx(b[0])},${gy(b[1])} ${gx(b[2])},${gy(b[3])} ${gx(1)},${gy(1)}`
  return (
    <>
      <svg ref={svg} class="canvas" viewBox={`0 0 ${W} ${H}`} style={{ height: H * (1) }} {...drag}>
        {[0.25, 0.5, 0.75].map((t) => (
          <line key={t} x1={gx(t)} x2={gx(t)} y1={gy(0)} y2={gy(1)} stroke="var(--line)" />
        ))}
        <rect x={gx(0)} y={gy(1)} width={gx(1) - gx(0)} height={gy(0) - gy(1)} fill="none" stroke="var(--line)" />
        <line x1={gx(0)} y1={gy(0)} x2={gx(1)} y2={gy(1)} stroke="var(--line)" stroke-dasharray="2 3" />
        <line x1={gx(0)} y1={gy(0)} x2={gx(b[0])} y2={gy(b[1])} stroke="var(--faint)" />
        <line x1={gx(1)} y1={gy(1)} x2={gx(b[2])} y2={gy(b[3])} stroke="var(--faint)" />
        <path d={d} fill="none" stroke="var(--text)" stroke-width="1.75" stroke-linecap="round" />
        <circle cx={gx(0)} cy={gy(0)} r="2.5" fill="var(--text)" />
        <circle cx={gx(1)} cy={gy(1)} r="2.5" fill="var(--text)" />
        {[0, 1].map((h) => (
          <g key={h}>
            <circle
              class="bh"
              cx={gx(b[h * 2])}
              cy={gy(b[h * 2 + 1])}
              r="12"
              fill="transparent"
              data-h={h}
              style={{ cursor: 'grab' }}
              // SVG attributes are case-sensitive: Preact would set a dead "tabIndex"
              tabindex={0}
              role="slider"
              aria-label={`Handle ${h + 1}`}
              aria-valuemin={0}
              aria-valuemax={1}
              aria-valuenow={b[h * 2]}
              aria-valuetext={`${b[h * 2]}, ${b[h * 2 + 1]}`}
              onKeyDown={(e) => onKey(e as unknown as KeyboardEvent, h)}
            />
            <circle cx={gx(b[h * 2])} cy={gy(b[h * 2 + 1])} r="5" fill="var(--bg)" stroke="var(--accent)" stroke-width="1.75" style={{ pointerEvents: 'none' }} />
          </g>
        ))}
      </svg>
      <BallPreview ease={b} />
      <VecFields value={b} defaults={nums(p.entry.saved)} labels={['x1', 'y1', 'x2', 'y2']} step={0.01} range={2} onChange={(v) => p.set(v.map((x, i) => (i % 2 ? x : clamp(x, 0, 1))))} begin={p.begin} end={p.end} />
      <div class="chips">
        {PRESETS.map(([name, v]) => (
          <button key={name} class="chip" data-on={v.every((x, i) => Math.abs(x - b[i]) < 1e-3)} onClick={() => p.set(v)}>
            {name}
          </button>
        ))}
      </div>
    </>
  )
}

/** A ball that travels a lane with the easing, on a loop. */
export function BallPreview({ ease, duration = 900 }: { ease: number[]; duration?: number }) {
  const ball = useRef<HTMLDivElement>(null)
  const trail = useRef<HTMLDivElement>(null)
  const easeRef = useRef(ease)
  easeRef.current = ease
  useEffect(() => {
    let raf = 0
    const start = performance.now()
    const tick = (now: number) => {
      const cycle = duration + 500
      const t = ((now - start) % cycle) / duration
      const x = t >= 1 ? 1 : bezierAt(easeRef.current, Math.max(0, t))
      const span = (ball.current?.parentElement?.clientWidth ?? 264) - 32
      if (ball.current) ball.current.style.transform = `translateX(${x * span}px)`
      if (trail.current) trail.current.style.width = `${clamp(x, 0, 1.2) * span}px`
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [duration])
  return (
    <div style={{ position: 'relative', height: 28, borderRadius: 8, boxShadow: 'inset 0 0 0 1px var(--line)', background: 'var(--bg)', overflow: 'hidden' }}>
      <div ref={trail} style={{ position: 'absolute', left: 16, top: 13, height: 2, background: 'var(--accent-soft)', borderRadius: 1 }} />
      <div ref={ball} style={{ position: 'absolute', left: 9, top: 7, width: 14, height: 14, borderRadius: 7, background: 'var(--accent)' }} />
    </div>
  )
}
