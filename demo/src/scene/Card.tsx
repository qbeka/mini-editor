import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import type { Bezier, Spring } from '@qbeka/mini-editor'
import { now, onTick } from '../clock'
import { posterDataUrl } from './posters'

export interface CardValues {
  spring: Spring
  ease: Bezier | number[]
  radius: number
  tint: string
}

export interface CardHandle {
  play: () => void
}

// cubic-bezier evaluation for the ease lane
function bezierAt([x1, y1, x2, y2]: number[], x: number) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by
  let lo = 0, hi = 1, t = x
  for (let i = 0; i < 24; i++) {
    const sx = ((ax * t + bx) * t + cx) * t
    if (sx < x) lo = t
    else hi = t
    t = (lo + hi) / 2
  }
  return ((ay * t + by) * t + cy) * t
}

/** A card that springs in, with an easing lane underneath. Driven by the demo clock. */
export const Card = forwardRef<CardHandle, { v: CardValues; label?: string; count?: number }>(function Card({ v, label, count }, ref) {
  const el = useRef<HTMLDivElement>(null)
  const fill = useRef<HTMLDivElement>(null)
  const knob = useRef<HTMLDivElement>(null)
  const vals = useRef(v)
  vals.current = v
  const st = useRef({ x: 1, vel: 0, target: 1, easeStart: -1e9 })
  const thumb = useMemo(() => posterDataUrl(3), [])

  const play = () => {
    const s = st.current
    s.x = 0
    s.vel = 0
    s.target = 1
    s.easeStart = now()
  }
  useImperativeHandle(ref, () => ({ play }))

  useEffect(() => {
    let last = now()
    return onTick((t) => {
      const s = st.current
      const { stiffness, damping, mass } = vals.current.spring
      // semi-implicit Euler, 8 substeps per frame
      const dt = Math.min(0.05, (t - last) / 1000) / 8
      last = t
      for (let i = 0; i < 8; i++) {
        const a = (-stiffness * (s.x - s.target) - damping * s.vel) / mass
        s.vel += a * dt
        s.x += s.vel * dt
      }
      if (el.current) {
        const y = (1 - s.x) * 56
        const sc = 0.9 + 0.1 * s.x
        el.current.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0) scale(${sc.toFixed(4)})`
        el.current.style.opacity = String(Math.min(1, Math.max(0, 0.2 + s.x * 0.8)))
      }
      const p = Math.min(1, Math.max(0, (t - s.easeStart) / 900))
      const e = bezierAt(vals.current.ease as number[], p)
      if (fill.current) fill.current.style.transform = `scaleX(${e.toFixed(4)})`
      if (knob.current) knob.current.style.transform = `translateX(${(e * 100).toFixed(3)}%)`
    })
  }, [])

  // Text follows the tint's lightness so it stays readable on any colour the card is tuned to.
  const dark = lightness(v.tint) < 0.6
  return (
    <div className="cardwrap" onClick={play}>
      {label && <div className="tag">{label}</div>}
      <div className="card" ref={el} style={{ borderRadius: v.radius, background: v.tint }}>
        <img src={thumb} alt="" style={{ borderRadius: Math.max(2, v.radius * 0.6) }} />
        <div className="meta" style={dark ? { color: '#fff' } : undefined}>
          <div className="t">Volume 07</div>
          {count !== undefined && <div className="s" style={dark ? { color: 'rgba(255,255,255,0.7)' } : undefined}>{Math.round(count)} posters</div>}
        </div>
      </div>
      <div className="lane">
        <div className="lanefill" ref={fill} />
        <div className="knobtrack" ref={knob}>
          <div className="knob" />
        </div>
      </div>
    </div>
  )
})

/** Oklab lightness (0..1) of a hex colour; unknown formats count as light. */
export function lightness(c: string) {
  const m = /^#([0-9a-f]{6})$/i.exec(c.trim())
  if (!m) return 1
  const lin = [0, 2, 4].map((i) => {
    const v = parseInt(m[1].slice(i, i + 2), 16) / 255
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
  })
  const [r, g, b] = lin
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const mm = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return 0.2104542553 * l + 0.793617785 * mm - 0.0040720468 * s
}
