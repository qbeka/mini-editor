// Value helpers. These ship in production (user code calls them), so they stay tiny and pure.

export const KIND = Symbol.for('mini-editor.kind')

export type Vec2 = [number, number]
export type Vec3 = [number, number, number]
export type Vec = Vec2 | Vec3

function tag<T extends object>(v: T, kind: string): T {
  Object.defineProperty(v, KIND, { value: kind })
  return v
}

export interface Spring {
  type: 'spring'
  stiffness: number
  damping: number
  mass: number
}
/** Spring transition. Usable as a Motion `transition`. */
export function spring(o: { stiffness?: number; damping?: number; mass?: number } = {}): Spring {
  return tag({ type: 'spring', stiffness: o.stiffness ?? 100, damping: o.damping ?? 10, mass: o.mass ?? 1 }, 'spring')
}

export type Bezier = [number, number, number, number] & { toString(): string }
/** Cubic bezier easing. A Motion `ease` array whose string form is `cubic-bezier(...)`. */
export function bezier(x1: number, y1: number, x2: number, y2: number): Bezier {
  const b = tag([x1, y1, x2, y2], 'bezier') as Bezier
  Object.defineProperty(b, 'toString', { value: () => `cubic-bezier(${b.join(', ')})` })
  return b
}

export type Path<V extends Vec = Vec> = V[] & { closed?: boolean }
/**
 * A smooth path through anchors, 2D or 3D. Each anchor is `[x, y]` / `[x, y, z]` with an automatic
 * (Catmull-Rom) tangent, or `[x, y, hx, hy]` / `[x, y, z, hx, hy, hz]` with an explicit tangent handle:
 * `h` is the offset from the anchor to its outgoing handle, mirrored for the incoming one.
 */
export function path<V extends number[]>(points: V[], opts: { closed?: boolean } = {}): Path<any> {
  const p = tag(points, 'path') as Path<any>
  if (opts.closed) Object.defineProperty(p, 'closed', { value: true })
  return p
}

/** Dimension of a path anchor: 2 or 3 (a handle doubles the length). */
export const dimOf = (pt: number[]) => (pt.length <= 3 ? pt.length : pt.length >> 1)
/** The anchor position of a path point, without its handle. */
export const anchorOf = (pt: number[]) => pt.slice(0, dimOf(pt))
/** The explicit handle offset of a path point, or null when its tangent is automatic. */
export const handleOf = (pt: number[]) => (pt.length > 3 ? pt.slice(dimOf(pt)) : null)

/**
 * Outgoing handle offset of every anchor: explicit handles as written, automatic ones from
 * Catmull-Rom (one third of the Hermite tangent), so the curve is a chain of cubic Beziers.
 */
export function pathHandles(p: number[][], closed = (p as Path).closed === true): number[][] {
  const n = p.length
  const out: number[][] = []
  if (!n) return out
  const dim = dimOf(p[0])
  const A = (k: number) => anchorOf(p[closed ? ((k % n) + n) % n : Math.max(0, Math.min(n - 1, k))])
  for (let i = 0; i < n; i++) {
    const h = handleOf(p[i])
    if (h) {
      out.push(h)
      continue
    }
    let prev = A(i - 1), next = A(i + 1)
    const a = A(i)
    if (!closed && i === 0) prev = a.map((v, d) => 2 * v - (next[d] ?? 0))
    if (!closed && i === n - 1) next = a.map((v, d) => 2 * v - (prev[d] ?? 0))
    if (n === 1) out.push(new Array(dim).fill(0))
    else out.push(a.map((_, d) => ((next[d] ?? 0) - (prev[d] ?? 0)) / 6))
  }
  return out
}

export interface Box {
  width?: number
  height?: number
  padding?: number | number[]
  borderRadius?: number
  gap?: number
}
/** Layout box. A React style object; tag the element with data-tune="id" for on-element handles. */
export function box<B extends Box>(b: B): B {
  return tag({ ...b }, 'box')
}

export interface Transform {
  position: Vec3
  rotation: Vec3
  scale: Vec3
}
/** 3D transform. Spread onto an R3F object: <mesh {...t} />. */
export function transform(t: Partial<Transform> = {}): Transform {
  return tag({ position: t.position ?? [0, 0, 0], rotation: t.rotation ?? [0, 0, 0], scale: t.scale ?? [1, 1, 1] }, 'transform')
}

export interface Camera {
  position: Vec3
  target: Vec3
  fov: number
}
export function camera(c: Partial<Camera> = {}): Camera {
  return tag({ position: c.position ?? [0, 0, 5], target: c.target ?? [0, 0, 0], fov: c.fov ?? 50 }, 'camera')
}

export type Uniforms<U extends Record<string, number | number[]>> = { [K in keyof U]: { value: U[K] } }
/** three.js uniforms map. Mutated in place while tuning, so pass it to a material once. */
export function uniforms<U extends Record<string, number | number[]>>(u: U): Uniforms<U> {
  const out = {} as Uniforms<U>
  for (const k in u) out[k] = { value: u[k] }
  return tag(out, 'uniforms')
}

/** Point and unit tangent at t in [0,1] along a path. */
export function samplePath(p: Vec[] | number[][], t: number, out: { point: number[]; tangent: number[] } = { point: [0, 0, 0], tangent: [1, 0, 0] }) {
  const pts = p as number[][]
  const closed = (p as Path).closed === true
  const n = pts.length
  if (n === 0) return out
  const dim = dimOf(pts[0])
  if (n === 1) {
    for (let i = 0; i < 3; i++) out.point[i] = i < dim ? pts[0][i] : 0
    return out
  }
  const H = pathHandles(pts, closed)
  const segs = closed ? n : n - 1
  let u = closed ? ((t % 1) + 1) % 1 : Math.min(1, Math.max(0, t))
  u *= segs
  let i = Math.floor(u)
  if (i >= segs) i = segs - 1
  const f = u - i, g = 1 - f
  const j = (i + 1) % n
  for (let d = 0; d < 3; d++) {
    if (d >= dim) {
      out.point[d] = 0
      out.tangent[d] = 0
      continue
    }
    const p0 = pts[i][d], p3 = pts[j][d]
    const p1 = p0 + H[i][d], p2 = p3 - H[j][d]
    out.point[d] = g * g * g * p0 + 3 * g * g * f * p1 + 3 * g * f * f * p2 + f * f * f * p3
    out.tangent[d] = 3 * g * g * (p1 - p0) + 6 * g * f * (p2 - p1) + 3 * f * f * (p3 - p2)
  }
  const len = Math.hypot(out.tangent[0], out.tangent[1], out.tangent[2])
  if (len > 1e-9) for (let d = 0; d < 3; d++) out.tangent[d] /= len
  else {
    // a zero-length handle at an end: fall back to the chord
    const c = [0, 1, 2].map((d) => (d < dim ? pts[j][d] - pts[i][d] : 0))
    const l = Math.hypot(c[0], c[1], c[2]) || 1
    for (let d = 0; d < 3; d++) out.tangent[d] = c[d] / l
  }
  return out
}

export interface TuneOptions {
  min?: number
  max?: number
  step?: number
  label?: string
  /** Shown after the number in its row, e.g. 'px' or 'ms'. */
  unit?: string
}

/** Which tangent handles an anchor shows: an open path's ends only have the one that shapes a segment. */
export function handleSigns(i: number, n: number, closed: boolean): (1 | -1)[] {
  if (closed || n < 2) return [1, -1]
  if (i === 0) return [1]
  if (i === n - 1) return [-1]
  return [1, -1]
}
