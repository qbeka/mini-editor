// Spring and bezier maths for the editors and for the overlay's own motion.

export interface SpringParams { stiffness: number; damping: number; mass: number }

/** Closed-form damped harmonic oscillator from 0 to 1, starting at rest. */
export function springAt(p: SpringParams, t: number): number {
  const { stiffness: k, damping: c, mass: m } = p
  const w0 = Math.sqrt(k / m)
  const zeta = c / (2 * Math.sqrt(k * m))
  if (zeta < 1) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta)
    return 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t))
  }
  if (zeta === 1) return 1 - Math.exp(-w0 * t) * (1 + w0 * t)
  const s = w0 * Math.sqrt(zeta * zeta - 1)
  const r1 = -zeta * w0 + s, r2 = -zeta * w0 - s
  return 1 - (r2 * Math.exp(r1 * t) - r1 * Math.exp(r2 * t)) / (r2 - r1)
}

/** Time until the spring stays within `eps` of rest. */
export function settleTime(p: SpringParams, eps = 0.002): number {
  const dt = 1 / 240
  let last = 0
  for (let t = 0; t < 10; t += dt) if (Math.abs(springAt(p, t) - 1) > eps) last = t
  return Math.min(10, last + dt)
}

export function dampingRatio(p: SpringParams) {
  return p.damping / (2 * Math.sqrt(p.stiffness * p.mass))
}

/** Motion-style "bounce": 1 - damping ratio, clamped to 0..1. */
export function bounceOf(p: SpringParams) {
  return Math.max(0, Math.min(1, 1 - dampingRatio(p)))
}

/** CSS linear() easing that follows a spring, plus its duration in ms. */
export function springEasing(p: SpringParams, points = 40): { easing: string; ms: number } {
  const T = settleTime(p, 0.001)
  const pts: string[] = []
  for (let i = 0; i <= points; i++) pts.push(String(Number(springAt(p, (i / points) * T).toFixed(4))))
  pts[points] = '1'
  return { easing: `linear(${pts.join(', ')})`, ms: Math.round(T * 1000) }
}

/** Evaluate cubic-bezier(x1,y1,x2,y2) at progress x (0..1). */
export function bezierAt(b: number[], x: number): number {
  const [x1, y1, x2, y2] = b
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t
  const dsx = (t: number) => (3 * ax * t + 2 * bx) * t + cx
  let t = x
  for (let i = 0; i < 8; i++) {
    const e = sx(t) - x
    const d = dsx(t)
    if (Math.abs(e) < 1e-6) break
    if (Math.abs(d) < 1e-6) break
    t -= e / d
  }
  if (t < 0 || t > 1 || Math.abs(sx(t) - x) > 1e-4) {
    let lo = 0, hi = 1
    t = x
    for (let i = 0; i < 30; i++) {
      if (sx(t) < x) lo = t
      else hi = t
      t = (lo + hi) / 2
    }
  }
  return ((ay * t + by) * t + cy) * t
}

// The overlay's own motion: one snappy spring, converted to CSS.
export const UI_SPRING = springEasing({ stiffness: 520, damping: 42, mass: 1 })
export const UI_SPRING_SOFT = springEasing({ stiffness: 380, damping: 30, mass: 1 })
