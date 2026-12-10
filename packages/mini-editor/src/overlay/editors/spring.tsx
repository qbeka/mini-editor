import { useEffect, useRef, useState } from 'preact/hooks'
import { dampingRatio, settleTime, springAt, type SpringParams } from '../motion'
import { Bar, clamp, Icon, useDrag, zoomOf } from '../ui'
import type { EditorProps } from './types'
import { plain } from '../../kinds'

const W = 276, H = 120, PX = 10, PT = 22, PB = 14
const WINDOWS = [0.5, 1, 1.5, 2, 3, 5, 10]

export function SpringEditor(p: EditorProps) {
  const s: SpringParams & { type: string } = p.value
  const sv: Partial<SpringParams> = p.entry.saved ?? {}
  const settle = settleTime(s)
  const T = WINDOWS.find((w) => w >= settle * 1.1) ?? 10
  const svg = useRef<SVGSVGElement>(null)
  const [playing, setPlaying] = useState(0)

  const gx = (t: number) => PX + (t / T) * (W - 2 * PX)
  const gy = (y: number) => H - PB - y * (H - PT - PB) * 0.8
  let d = ''
  for (let i = 0; i <= 120; i++) {
    const t = (i / 120) * T
    d += `${i ? 'L' : 'M'}${gx(t).toFixed(1)},${gy(springAt(s, t)).toFixed(1)}`
  }

  // Drag the graph: left/right is response (stiffness), up/down is bounce (damping). Mapped from the total travel, so nothing drifts.
  const from = useRef({ s, x: 0, y: 0 })
  const drag = useDrag({
    onStart: (e) => {
      ;(e.currentTarget as SVGElement).focus({ preventScroll: true })
      from.current = { s, x: 0, y: 0 }
      p.begin()
    },
    onMove: (sdx, sdy) => {
      // the same feel per CSS px when the overlay is scaled
      const z = zoomOf(svg.current)
      const f = from.current
      f.x += sdx / z
      f.y += sdy / z
      const stiffness = clamp(Math.round(f.s.stiffness * Math.exp(-f.x * 0.012)), 1, 2000)
      const zeta = clamp(dampingRatio(f.s) + f.y * 0.006, 0.05, 2)
      const damping = Number((zeta * 2 * Math.sqrt(stiffness * f.s.mass)).toFixed(1))
      p.set({ ...f.s, stiffness, damping })
    },
    onEnd: () => p.end(),
  })

  // Arrow keys step as a 4 px drag would (Shift x10): right is stiffer (the slider's value), up is bouncier.
  // the panel re-renders once a frame: keys read the store's live value, not the last render
  const onKey = (e: KeyboardEvent) => {
    const s: SpringParams & { type: string } = plain(p.entry.value)
    const k = e.shiftKey ? 40 : 4
    const x = e.key === 'ArrowRight' ? -k : e.key === 'ArrowLeft' ? k : 0
    const y = e.key === 'ArrowDown' ? k : e.key === 'ArrowUp' ? -k : 0
    if (!x && !y) return
    e.preventDefault()
    e.stopPropagation()
    const stiffness = clamp(Math.round(s.stiffness * Math.exp(-x * 0.012)), 1, 2000)
    const zeta = clamp(dampingRatio(s) + y * 0.006, 0.05, 2)
    p.begin()
    p.set({ ...s, stiffness, damping: Number((zeta * 2 * Math.sqrt(stiffness * s.mass)).toFixed(1)) })
    p.end()
  }

  return (
    <>
      <svg
        ref={svg}
        class="canvas"
        viewBox={`0 0 ${W} ${H}`}
        style={{ height: H, cursor: 'move' }}
        // SVG attributes are case-sensitive: Preact would set a dead "tabIndex"
        tabindex={0}
        role="slider"
        aria-label="Response"
        aria-valuemin={1}
        aria-valuemax={2000}
        aria-valuenow={s.stiffness}
        aria-valuetext={`stiffness ${s.stiffness}, damping ${s.damping}`}
        onKeyDown={(e) => onKey(e as unknown as KeyboardEvent)}
        {...drag}
      >
        <line x1={PX} x2={W - PX} y1={gy(1)} y2={gy(1)} stroke="var(--line-hi)" stroke-dasharray="2 3" />
        <line x1={PX} x2={W - PX} y1={gy(0)} y2={gy(0)} stroke="var(--line)" />
        <line x1={gx(settle)} x2={gx(settle)} y1={PT - 8} y2={gy(0)} stroke="var(--accent)" stroke-opacity="0.35" />
        <path d={d} fill="none" stroke="var(--text)" stroke-width="1.75" stroke-linejoin="round" />
        <text x={W - PX} y={H - 3} text-anchor="end" font-size="9.5" fill="var(--faint)" font-family="var(--mono)">{T}s</text>
        <text x={Math.min(gx(settle) + 4, W - 60)} y={PT - 10} font-size="9.5" fill="var(--accent)" font-family="var(--mono)">{settle.toFixed(2)}s</text>
        {playing > 0 && <PlayHead key={playing} s={s} T={T} gx={gx} gy={gy} />}
      </svg>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <button class="icon" style={{ boxShadow: 'inset 0 0 0 1px var(--line)', background: 'var(--bg)', color: 'var(--text)' }} onClick={() => setPlaying((n) => n + 1)} aria-label="Play">
          <Icon.play />
        </button>
        <SpringLane s={s} play={playing} />
      </div>
      <Bar label="Stiffness" def={sv.stiffness} value={s.stiffness} min={1} max={1000} step={1} onBegin={p.begin} onEnd={p.end} onChange={(v) => p.set({ ...s, stiffness: v })} />
      <Bar label="Damping" def={sv.damping} value={s.damping} min={1} max={100} step={0.5} onBegin={p.begin} onEnd={p.end} onChange={(v) => p.set({ ...s, damping: v })} />
      <Bar label="Mass" def={sv.mass ?? 1} value={s.mass} min={0.1} max={5} step={0.05} onBegin={p.begin} onEnd={p.end} onChange={(v) => p.set({ ...s, mass: v })} />
    </>
  )
}

function PlayHead({ s, T, gx, gy }: { s: SpringParams; T: number; gx: (t: number) => number; gy: (y: number) => number }) {
  const ref = useRef<SVGCircleElement>(null)
  useEffect(() => {
    const start = performance.now()
    let raf = 0
    const tick = (now: number) => {
      const t = Math.min(T, (now - start) / 1000)
      ref.current?.setAttribute('cx', String(gx(t)))
      ref.current?.setAttribute('cy', String(gy(springAt(s, t))))
      if (t < T) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])
  return <circle ref={ref} r="4" fill="var(--accent)" cx={gx(0)} cy={gy(0)} />
}

/** A block that springs across the lane each time play is pressed. */
function SpringLane({ s, play }: { s: SpringParams; play: number }) {
  const block = useRef<HTMLDivElement>(null)
  const dir = useRef(0)
  useEffect(() => {
    if (!play) return
    dir.current = 1 - dir.current
    const from = 1 - dir.current, to = dir.current
    const start = performance.now()
    const T = settleTime(s)
    let raf = 0
    const tick = (now: number) => {
      const t = (now - start) / 1000
      const k = springAt(s, t)
      const x = from + (to - from) * k
      const span = (block.current?.parentElement?.clientWidth ?? 220) - 30
      if (block.current) block.current.style.transform = `translateX(${x * span}px)`
      if (t < T) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [play])
  return (
    <div style={{ flex: 1, position: 'relative', height: 28, borderRadius: 8, boxShadow: 'inset 0 0 0 1px var(--line)', background: 'var(--bg)', overflow: 'hidden' }}>
      <div ref={block} style={{ position: 'absolute', left: 7, top: 7, width: 14, height: 14, borderRadius: 4, background: 'var(--accent)' }} />
    </div>
  )
}
