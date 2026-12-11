import { createPortal } from 'preact/compat'
import { useEffect, useRef, useState } from 'preact/hooks'
import { anchorOf, dimOf, handleOf, handleSigns, pathHandles, samplePath, type Vec } from '../../values'
import { Icon, Seg, clamp, cssVar, useCanvas, zoomOf } from '../ui'
import type { Store } from '../../store'
import { nums, VecFields } from './basic'
import type { EditorProps } from './types'
import { copyPrompt, promptFor } from '../prompt'

type V3 = [number, number, number]
export type ViewMode = 'persp' | 'top' | 'front' | 'side' | '2d'

interface Cam {
  mode: ViewMode
  yaw: number
  pitch: number
  dist: number
  target: V3
  scale: number // px per unit in ortho
}

const sub = (a: number[], b: number[]): V3 => [a[0] - b[0], a[1] - b[1], (a[2] ?? 0) - (b[2] ?? 0)]
const add = (a: number[], b: number[]): V3 => [a[0] + b[0], a[1] + b[1], (a[2] ?? 0) + (b[2] ?? 0)]
const mul = (a: number[], k: number): V3 => [a[0] * k, a[1] * k, (a[2] ?? 0) * k]
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + (a[2] ?? 0) * (b[2] ?? 0)
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}
const to3 = (p: number[]): V3 => [p[0], p[1], p[2] ?? 0]
const r3 = (v: number) => Number(v.toFixed(3))

const FOV = (38 * Math.PI) / 180

/** Step for a path: pixel-space paths snap to whole units, scene paths to millimetres. */
export function pathStep(pts: number[][]) {
  let lo = Infinity, hi = -Infinity
  for (const p of pts) for (const v of p) (lo = Math.min(lo, v)), (hi = Math.max(hi, v))
  const ext = hi - lo
  return { ext: Math.max(1, ext), step: ext > 100 ? 1 : ext > 10 ? 0.1 : 0.001 }
}
const q = (v: number, step: number) => Number((Math.round(v / step) * step).toFixed(step >= 1 ? 0 : step >= 0.1 ? 1 : 3))
const AXES: V3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]

export interface Frame { w: number; h: number }
const isClosed = (v: any) => v?.closed === true
/** The element a 2D path is drawn on: data-tune="id" (space-separated ids allowed). */
export const elementFor = (id: string) => document.querySelector(`[data-tune~="${CSS.escape(id)}"]`) as HTMLElement | null

/** Track an element's client rect every frame. */
export function useElementRect(id: string, on = true) {
  const [rect, setRect] = useState<DOMRect | null>(null)
  const el = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (!on) return
    let raf = 0
    const tick = () => {
      el.current = elementFor(id)
      const r = el.current?.getBoundingClientRect() ?? null
      setRect((prev) => (prev && r && prev.x === r.x && prev.y === r.y && prev.width === r.width && prev.height === r.height ? prev : r))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [id, on])
  return { rect, el }
}

/** Replace point i, keeping its handle unless one is given. */
function withAnchor(pt: number[], a: number[]) {
  const h = handleOf(pt)
  return h ? [...a, ...h] : a
}

/** A camera (perspective orbit or orthographic) with project/unproject. */
export function makeProjector(cam: Cam, w: number, h: number) {
  const cx = w / 2, cy = h / 2
  let r: V3, u: V3, f: V3, eye: V3
  if (cam.mode === 'persp') {
    eye = add(cam.target, mul([Math.cos(cam.pitch) * Math.sin(cam.yaw), Math.sin(cam.pitch), Math.cos(cam.pitch) * Math.cos(cam.yaw)], cam.dist))
    f = norm(sub(cam.target, eye))
    r = norm(cross(f, [0, 1, 0]))
    u = cross(r, f)
  } else {
    eye = cam.target
    if (cam.mode === 'top') (r = [1, 0, 0]), (u = [0, 0, -1]), (f = [0, -1, 0])
    else if (cam.mode === 'side') (r = [0, 0, -1]), (u = [0, 1, 0]), (f = [-1, 0, 0])
    else if (cam.mode === '2d') (r = [1, 0, 0]), (u = [0, -1, 0]), (f = [0, 0, -1])
    else (r = [1, 0, 0]), (u = [0, 1, 0]), (f = [0, 0, -1])
  }
  const focal = cy / Math.tan(FOV / 2)
  const persp = cam.mode === 'persp'
  const toCam = (p: number[]): V3 => {
    const d = sub(to3(p), eye)
    return [dot(d, r), dot(d, u), dot(d, f)]
  }
  const fromCam = (c: V3): [number, number] | null => {
    if (!persp) return [cx + c[0] * cam.scale, cy - c[1] * cam.scale]
    if (c[2] < 0.05) return null
    return [cx + (c[0] / c[2]) * focal, cy - (c[1] / c[2]) * focal]
  }
  const project = (p: number[]) => fromCam(toCam(p))
  /** Pixels per world unit at point p. */
  const ppu = (p: number[]) => (persp ? focal / Math.max(0.05, toCam(p)[2]) : cam.scale)
  const ray = (sx: number, sy: number): { o: V3; d: V3 } => {
    if (!persp) {
      const o = add(add(eye, mul(r, (sx - cx) / cam.scale)), mul(u, -(sy - cy) / cam.scale))
      return { o: add(o, mul(f, -1000)), d: f }
    }
    return { o: eye, d: norm(add(add(f, mul(r, (sx - cx) / focal)), mul(u, -(sy - cy) / focal))) }
  }
  /** Draw a world-space segment, clipped against the near plane. */
  const segment = (a: number[], b: number[]): [number, number, number, number] | null => {
    let ca = toCam(a), cb = toCam(b)
    if (persp) {
      const near = 0.06
      if (ca[2] < near && cb[2] < near) return null
      if (ca[2] < near) ca = add(ca, mul(sub(cb, ca), (near - ca[2]) / (cb[2] - ca[2])))
      if (cb[2] < near) cb = add(cb, mul(sub(ca, cb), (near - cb[2]) / (ca[2] - cb[2])))
    }
    const pa = fromCam(ca), pb = fromCam(cb)
    if (!pa || !pb) return null
    return [pa[0], pa[1], pb[0], pb[1]]
  }
  return { project, ppu, ray, segment, r, u, f, eye, persp }
}

export function fit(points: number[][], mode: ViewMode, w: number, h: number, frame?: Frame | null): Cam {
  if (mode === '2d' && frame) {
    // 2D paths live in their element's pixel space: frame the element with 8% padding
    const scale = Math.min((w || 260) / (frame.w * 1.16), (h || 200) / (frame.h * 1.16))
    return { mode, yaw: 0, pitch: 0, dist: 1, target: [frame.w / 2, frame.h / 2, 0], scale }
  }
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity]
  for (const p of points) for (let i = 0; i < 3; i++) (lo[i] = Math.min(lo[i], p[i] ?? 0)), (hi[i] = Math.max(hi[i], p[i] ?? 0))
  const c: V3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2]
  const ext = Math.max(0.5, hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2])
  const scale = (Math.min(w || 260, h || 200) * 0.72) / ext
  return { mode, yaw: 0.65, pitch: 0.42, dist: ext * 1.9 + 1, target: c, scale }
}

export function gridStep(ppu: number) {
  for (const s of [0.1, 0.25, 0.5, 1, 2, 5, 10, 25, 50, 100, 250, 500]) if (s * ppu >= 22) return s
  return 1000
}

interface Hit {
  kind: 'point' | 'axis' | 'plane' | 'handle' | 'empty'
  index?: number
  axis?: number
  plane?: [number, number]
  sign?: 1 | -1
}

export function PathView(p: EditorProps & { height: number | string; big?: boolean; mode: ViewMode; onMode: (m: ViewMode) => void; frame?: Frame | null; clear?: boolean }) {
  const pts: number[][] = p.value
  const is2d = pts[0] ? dimOf(pts[0]) === 2 : false
  const A = pts.map((pt) => to3(anchorOf(pt)))
  const H = pathHandles(pts, isClosed(p.value)).map((h) => to3(h))
  const mode = p.mode
  const setMode = p.onMode
  const cam = useRef<Cam | null>(null)
  const [, force] = useState(0)
  const sel = p.store.selected === p.entry.id ? clamp(p.store.point, 0, pts.length - 1) : 0
  const hover = useRef<Hit | null>(null)
  const drag = useRef<{ hit: Hit; x: number; y: number; plane?: { n: V3; o: V3 }; acc?: V3 } | null>(null)
  const frameKey = p.frame ? `${p.frame.w}x${p.frame.h}` : ''
  const canvas = useCanvas(
    (ctx, w, h) => {
      if (!cam.current || cam.current.mode !== mode || (cam.current as any).frameKey !== frameKey) {
        cam.current = fit(pts.map(anchorOf), mode, w, h, p.frame)
        ;(cam.current as any).frameKey = frameKey
      }
      draw(ctx, w, h)
    },
    [pts, mode, sel, frameKey, p.root.getAttribute('data-theme')],
  )

  const select = (i: number) => p.store.select(p.entry.id, i)
  const setPoint = (i: number, pt: number[]) => p.set(pts.map((q, j) => (j === i ? pt : q)))

  function colors() {
    const el = p.root
    return {
      text: cssVar(el, '--text', '#111'),
      line: cssVar(el, '--line', 'rgba(0,0,0,.08)'),
      lineHi: cssVar(el, '--line-hi', 'rgba(0,0,0,.14)'),
      faint: cssVar(el, '--faint', '#aaa'),
      accent: cssVar(el, '--accent', '#2563eb'),
      bg: cssVar(el, '--bg', '#fff'),
      axes: [cssVar(el, '--x', '#e5484d'), cssVar(el, '--y', '#2f9e5d'), cssVar(el, '--z', '#3e63dd')],
    }
  }

  function gizmo(P: ReturnType<typeof makeProjector>, at: number[]) {
    if (is2d) return null // 2D: a ring on the selected anchor is enough
    const o = P.project(at)
    if (!o) return null
    const len = p.big ? 64 : 44
    const k = 1 / P.ppu(at)
    const axes = AXES.map((a, i) => {
      const e = P.project(add(to3(at), mul(a, k)))
      if (!e) return null
      const dx = e[0] - o[0], dy = e[1] - o[1]
      const l = Math.hypot(dx, dy)
      if (l < 0.25) return null
      return { i, dir: [dx / l, dy / l] as [number, number], end: [o[0] + (dx / l) * len, o[1] + (dy / l) * len] as [number, number], scale: l }
    })
    return { o, axes, len }
  }

  /** Screen positions of the selected anchor's two handles. */
  function handleSpots(P: ReturnType<typeof makeProjector>) {
    const a = A[sel], h = H[sel]
    if (!a || !h) return []
    return handleSigns(sel, A.length, isClosed(p.value)).map((s) => ({ s, at: add(a, mul(h, s)), px: P.project(add(a, mul(h, s))) }))
  }

  function draw(ctx: CanvasRenderingContext2D, w: number, h: number) {
    const C = colors()
    const P = makeProjector(cam.current!, w, h)
    const center = cam.current!.target
    if (is2d && p.frame) {
      // the element itself
      const a = P.project([0, 0, 0]), b = P.project([p.frame.w, p.frame.h, 0])
      if (a && b) {
        ctx.fillStyle = C.line
        ctx.fillRect(a[0], a[1], b[0] - a[0], b[1] - a[1])
        ctx.strokeStyle = C.lineHi
        ctx.lineWidth = 1
        ctx.strokeRect(a[0] + 0.5, a[1] + 0.5, b[0] - a[0] - 1, b[1] - a[1] - 1)
      }
    } else {
      // Grid on the ground plane (or the view plane for ortho views)
      const step = gridStep(P.ppu(center))
      const n = 14
      const plane: [number, number] = mode === 'front' || mode === '2d' ? [0, 1] : mode === 'side' ? [2, 1] : [0, 2]
      const base = to3(center)
      const snap = (v: number) => Math.round(v / step) * step
      ctx.lineWidth = 1
      for (let i = -n; i <= n; i++) {
        for (const dir of [0, 1]) {
          const a = dir ? plane[0] : plane[1], b = dir ? plane[1] : plane[0]
          const p0: V3 = [0, 0, 0], p1: V3 = [0, 0, 0]
          p0[a] = snap(base[a]) + i * step
          p1[a] = p0[a]
          p0[b] = snap(base[b]) - n * step
          p1[b] = snap(base[b]) + n * step
          const s = P.segment(p0, p1)
          if (!s) continue
          ctx.strokeStyle = Math.abs(p0[a]) < 1e-9 ? C.lineHi : C.line
          ctx.beginPath()
          ctx.moveTo(s[0], s[1])
          ctx.lineTo(s[2], s[3])
          ctx.stroke()
        }
      }
    }
    // Curve
    const N = Math.max(64, pts.length * 24)
    const tmp = { point: [0, 0, 0], tangent: [0, 0, 0] }
    ctx.strokeStyle = C.text
    ctx.lineWidth = p.big ? 1.75 : 1.5
    ctx.lineJoin = 'round'
    ctx.beginPath()
    let started = false
    let prev: number[] | null = null
    for (let i = 0; i <= N; i++) {
      samplePath(p.value as Vec[], i / N, tmp)
      const cur = tmp.point.slice()
      if (prev) {
        const s = P.segment(prev, cur)
        if (s) {
          if (!started) ctx.moveTo(s[0], s[1]), (started = true)
          ctx.lineTo(s[2], s[3])
        } else started = false
      }
      prev = cur
    }
    ctx.stroke()
    // Tangent handles of the selected anchor
    const spots = handleSpots(P)
    const explicit = !!(pts[sel] && handleOf(pts[sel]))
    const ap = A[sel] ? P.project(A[sel]) : null
    if (ap && spots.length && spots.every((sp) => sp.px)) {
      ctx.strokeStyle = C.accent
      ctx.lineWidth = 1
      ctx.beginPath()
      for (const sp of spots) {
        ctx.moveTo(ap[0], ap[1])
        ctx.lineTo(sp.px![0], sp.px![1])
      }
      ctx.stroke()
      for (const sp of spots) {
        const hov = hover.current?.kind === 'handle' && hover.current.sign === sp.s
        const r = hov ? 4 : 3.25
        ctx.fillStyle = explicit ? C.accent : C.bg
        ctx.strokeStyle = C.accent
        ctx.lineWidth = 1.25
        ctx.fillRect(sp.px![0] - r, sp.px![1] - r, r * 2, r * 2)
        ctx.strokeRect(sp.px![0] - r, sp.px![1] - r, r * 2, r * 2)
      }
    }
    // Anchors
    A.forEach((pt, i) => {
      const s = P.project(pt)
      if (!s) return
      const on = i === sel
      const hov = hover.current?.kind === 'point' && hover.current.index === i
      if (on && is2d) {
        ctx.beginPath()
        ctx.arc(s[0], s[1], 9, 0, Math.PI * 2)
        ctx.strokeStyle = C.accent
        ctx.globalAlpha = 0.35
        ctx.lineWidth = 1.5
        ctx.stroke()
        ctx.globalAlpha = 1
      }
      ctx.beginPath()
      ctx.arc(s[0], s[1], on || hov ? 5 : 4, 0, Math.PI * 2)
      ctx.fillStyle = on ? C.accent : C.bg
      ctx.fill()
      ctx.lineWidth = 1.5
      ctx.strokeStyle = C.accent
      ctx.stroke()
    })
    // Gizmo on the selected anchor (3D views only)
    const g = A[sel] && gizmo(P, A[sel])
    if (g) {
      const [ox, oy] = g.o
      for (const [a, b] of [[0, 1], [1, 2], [0, 2]] as [number, number][]) {
        const AX = g.axes[a], BX = g.axes[b]
        if (!AX || !BX) continue
        const q = 0.25 * g.len, s = 0.16 * g.len
        const pa = [AX.dir[0] * q, AX.dir[1] * q], pb = [BX.dir[0] * q, BX.dir[1] * q]
        const ea = [AX.dir[0] * s, AX.dir[1] * s], eb = [BX.dir[0] * s, BX.dir[1] * s]
        const third = [0, 1, 2].find((x) => x !== a && x !== b)!
        const hov = hover.current?.kind === 'plane' && hover.current.plane![0] === a && hover.current.plane![1] === b
        ctx.fillStyle = C.axes[third]
        ctx.globalAlpha = hov ? 0.7 : 0.3
        ctx.beginPath()
        ctx.moveTo(ox + pa[0] + pb[0], oy + pa[1] + pb[1])
        ctx.lineTo(ox + pa[0] + pb[0] + ea[0], oy + pa[1] + pb[1] + ea[1])
        ctx.lineTo(ox + pa[0] + pb[0] + ea[0] + eb[0], oy + pa[1] + pb[1] + ea[1] + eb[1])
        ctx.lineTo(ox + pa[0] + pb[0] + eb[0], oy + pa[1] + pb[1] + eb[1])
        ctx.closePath()
        ctx.fill()
        ctx.globalAlpha = 1
      }
      for (const ax of g.axes) {
        if (!ax) continue
        const hov = (hover.current?.kind === 'axis' && hover.current.axis === ax.i) || (drag.current?.hit.kind === 'axis' && drag.current.hit.axis === ax.i)
        ctx.strokeStyle = C.axes[ax.i]
        ctx.fillStyle = C.axes[ax.i]
        ctx.lineWidth = hov ? 2.5 : 1.75
        ctx.beginPath()
        ctx.moveTo(ox, oy)
        ctx.lineTo(ax.end[0] - ax.dir[0] * 6, ax.end[1] - ax.dir[1] * 6)
        ctx.stroke()
        const [dx, dy] = ax.dir
        const hs = hov ? 5 : 4
        ctx.beginPath()
        ctx.moveTo(ax.end[0] + dx * 2, ax.end[1] + dy * 2)
        ctx.lineTo(ax.end[0] - dx * 7 - dy * hs, ax.end[1] - dy * 7 + dx * hs)
        ctx.lineTo(ax.end[0] - dx * 7 + dy * hs, ax.end[1] - dy * 7 - dx * hs)
        ctx.closePath()
        ctx.fill()
      }
    }
  }

  function hitTest(sx: number, sy: number): Hit {
    const el = canvas.ref.current!
    const P = makeProjector(cam.current!, el.clientWidth, el.clientHeight)
    for (const sp of handleSpots(P)) if (sp.px && Math.hypot(sp.px[0] - sx, sp.px[1] - sy) < 7) return { kind: 'handle', sign: sp.s }
    const g = A[sel] && gizmo(P, A[sel])
    if (g) {
      for (const ax of g.axes) {
        if (!ax) continue
        if (distToSeg(sx, sy, g.o[0] + ax.dir[0] * 10, g.o[1] + ax.dir[1] * 10, ax.end[0], ax.end[1]) < 7) return { kind: 'axis', axis: ax.i }
      }
      for (const [a, b] of [[0, 1], [1, 2], [0, 2]] as [number, number][]) {
        const AX = g.axes[a], BX = g.axes[b]
        if (!AX || !BX) continue
        const q = 0.25 * g.len, s = 0.16 * g.len
        const mx = g.o[0] + (AX.dir[0] + BX.dir[0]) * (q + s / 2), my = g.o[1] + (AX.dir[1] + BX.dir[1]) * (q + s / 2)
        if (Math.hypot(sx - mx, sy - my) < s * 0.8) return { kind: 'plane', plane: [a, b] }
      }
    }
    let best = -1, bd = 10
    A.forEach((pt, i) => {
      const s = P.project(pt)
      if (!s) return
      const d = Math.hypot(s[0] - sx, s[1] - sy) - (i === sel ? 2 : 0)
      if (d < bd) (bd = d), (best = i)
    })
    if (best >= 0) return { kind: 'point', index: best }
    return { kind: 'empty' }
  }

  const local = (e: PointerEvent | MouseEvent) => {
    const c = canvas.ref.current!
    const r = c.getBoundingClientRect()
    const z = zoomOf(c)
    return [(e.clientX - r.left) / z, (e.clientY - r.top) / z]
  }

  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.button !== 2) return
    const [sx, sy] = local(e)
    const hit = e.button === 2 ? { kind: 'empty' as const } : hitTest(sx, sy)
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    canvas.ref.current!.focus({ preventScroll: true })
    if (hit.kind === 'point') select(hit.index!)
    drag.current = { hit, x: sx, y: sy }
    if (hit.kind !== 'empty') {
      p.begin()
      const el = canvas.ref.current!
      const P = makeProjector(cam.current!, el.clientWidth, el.clientHeight)
      const idx = hit.kind === 'point' ? hit.index! : sel
      const at = hit.kind === 'handle' ? add(A[idx], mul(H[idx], hit.sign!)) : A[idx]
      let n: V3 | null = null
      if (hit.kind === 'plane') n = AXES[[0, 1, 2].find((x) => x !== hit.plane![0] && x !== hit.plane![1])!]
      else if (hit.kind === 'point') n = P.persp ? [0, 1, 0] : (P.f.map((v) => -v) as V3)
      else if (hit.kind === 'handle') n = P.f.map((v) => -v) as V3
      if (n) drag.current.plane = { n, o: at }
      drag.current.acc = at
    }
    e.preventDefault()
  }

  const onMove = (e: PointerEvent) => {
    const [sx, sy] = local(e)
    const d = drag.current
    const el = canvas.ref.current!
    if (!d) {
      const h = hitTest(sx, sy)
      const changed = JSON.stringify(h) !== JSON.stringify(hover.current)
      hover.current = h
      el.style.cursor = h.kind === 'empty' ? (mode === 'persp' ? 'grab' : 'default') : h.kind === 'point' ? 'pointer' : 'move'
      if (changed) canvas.paint()
      return
    }
    const dx = sx - d.x, dy = sy - d.y
    d.x = sx
    d.y = sy
    const c = cam.current!
    if (d.hit.kind === 'empty') {
      if (mode === 'persp' && !e.shiftKey) {
        c.yaw -= dx * 0.008
        c.pitch = clamp(c.pitch + dy * 0.008, -1.45, 1.45)
      } else {
        const P = makeProjector(c, el.clientWidth, el.clientHeight)
        const k = 1 / P.ppu(c.target)
        c.target = add(c.target, add(mul(P.r, -dx * k), mul(P.u, dy * k)))
      }
      canvas.paint()
      return
    }
    const P = makeProjector(c, el.clientWidth, el.clientHeight)
    const idx = d.hit.kind === 'point' ? d.hit.index! : sel
    let next: V3 = d.acc!
    if (d.hit.kind === 'axis') {
      const a = AXES[d.hit.axis!]
      const cur = A[idx]
      const o = P.project(cur), e2 = P.project(add(cur, a))
      if (!o || !e2) return
      const sxv = e2[0] - o[0], syv = e2[1] - o[1]
      const l2 = sxv * sxv + syv * syv
      if (l2 < 1e-6) return
      const t = (dx * sxv + dy * syv) / l2
      d.acc = add(d.acc!, mul(a, t))
      next = d.acc!
    } else if (d.plane) {
      const hitAt = (x: number, y: number) => {
        const ray = P.ray(x, y)
        const den = dot(ray.d, d.plane!.n)
        if (Math.abs(den) < 1e-4) return null
        const t = dot(sub(d.plane!.o, ray.o), d.plane!.n) / den
        return add(ray.o, mul(ray.d, t))
      }
      const a = hitAt(sx - dx, sy - dy), b = hitAt(sx, sy)
      if (!a || !b) return
      d.acc = add(d.acc!, sub(b, a))
      next = d.acc!
    }
    const { step, ext } = pathStep(pts)
    const snapK = e.shiftKey ? (ext > 100 ? 10 : 0.25) : step
    const dim = is2d ? 2 : 3
    if (d.hit.kind === 'handle') {
      const a = A[idx]
      const hv = sub(next, a).map((v) => q(v * d.hit.sign!, step)).slice(0, dim)
      setPoint(idx, [...anchorOf(pts[idx]), ...hv])
      return
    }
    const fin = next.map((v) => q(v, snapK)).slice(0, dim)
    setPoint(idx, withAnchor(pts[idx], fin))
  }

  const onUp = () => {
    const d = drag.current
    drag.current = null
    if (d && d.hit.kind !== 'empty') p.end()
  }

  const onWheel = (e: WheelEvent) => {
    e.preventDefault()
    const c = cam.current!
    const k = Math.exp(e.deltaY * 0.0015)
    if (c.mode === 'persp') c.dist = clamp(c.dist * k, 0.2, 5000)
    else c.scale = clamp(c.scale / k, 0.5, 20000)
    canvas.paint()
  }

  const onDbl = (e: MouseEvent) => {
    const [sx, sy] = local(e)
    const hit = hitTest(sx, sy)
    // double-click an anchor or handle: back to an automatic tangent
    if (hit.kind === 'point' || hit.kind === 'handle') {
      const i = hit.kind === 'point' ? hit.index! : sel
      if (handleOf(pts[i])) setPoint(i, anchorOf(pts[i]))
      return
    }
    const el = canvas.ref.current!
    const P = makeProjector(cam.current!, el.clientWidth, el.clientHeight)
    const segs = pts.length - 1
    let best = { d: 14, seg: -1, pt: [0, 0, 0] as number[] }
    const tmp = { point: [0, 0, 0], tangent: [0, 0, 0] }
    for (let i = 0; i <= segs * 24; i++) {
      const t = i / (segs * 24)
      samplePath(p.value as Vec[], t, tmp)
      const s = P.project(tmp.point)
      if (!s) continue
      const d = Math.hypot(s[0] - sx, s[1] - sy)
      if (d < best.d) best = { d, seg: Math.min(segs - 1, Math.floor(t * segs)), pt: tmp.point.map((v) => q(v, pathStep(pts).step)) }
    }
    if (best.seg < 0) return
    const np = is2d ? best.pt.slice(0, 2) : best.pt
    p.set([...pts.slice(0, best.seg + 1), np, ...pts.slice(best.seg + 1)])
    select(best.seg + 1)
  }

  const onKey = (e: KeyboardEvent) => {
    const k = e.key
    if ((k === 'Backspace' || k === 'Delete') && pts.length > 2) {
      p.set(pts.filter((_, i) => i !== sel))
      select(Math.max(0, sel - 1))
    } else if (!is2d && ['1', '2', '3', '4'].includes(k)) setMode((['persp', 'top', 'front', 'side'] as ViewMode[])[+k - 1])
    else if (k === 'f') {
      cam.current = null
      force((n) => n + 1)
      canvas.paint()
    } else if (k === 'ArrowLeft' || k === 'ArrowRight') select(clamp(sel + (k === 'ArrowLeft' ? -1 : 1), 0, pts.length - 1))
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <canvas
      ref={canvas.ref}
      class="canvas"
      tabIndex={0}
      aria-label="Path"
      style={{ height: p.height, outline: 'none', ...(p.clear ? { background: 'transparent', boxShadow: 'none' } : {}) }}
      data-mode={mode}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onWheel={onWheel}
      onDblClick={onDbl}
      onKeyDown={onKey}
      onContextMenu={(e) => e.preventDefault()}
    />
  )
}

function distToSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const vx = bx - ax, vy = by - ay
  const t = clamp(((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy || 1), 0, 1)
  return Math.hypot(px - (ax + vx * t), py - (ay + vy * t))
}

/** A 2D path drawn on its element: the curve, anchors and the selected anchor's handles, all draggable. */
function PathOnElement(p: EditorProps & { rect: DOMRect; el: HTMLElement }) {
  const pts: number[][] = p.value
  const live = useRef(pts)
  live.current = pts
  const sel = p.store.selected === p.entry.id ? clamp(p.store.point, 0, pts.length - 1) : 0
  const k = p.rect.width / (p.el.offsetWidth || p.rect.width)
  const X = (v: number[]) => [p.rect.left + v[0] * k, p.rect.top + v[1] * k]
  const H = pathHandles(pts, isClosed(p.value))
  const tmp = { point: [0, 0, 0], tangent: [0, 0, 0] }
  let d = ''
  const N = Math.max(48, pts.length * 24)
  for (let i = 0; i <= N; i++) {
    samplePath(p.value as Vec[], i / N, tmp)
    const [x, y] = X(tmp.point)
    d += `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`
  }
  const step = pathStep(pts).step
  const startDrag = (e: PointerEvent, i: number, sign: 0 | 1 | -1) => {
    e.preventDefault()
    e.stopPropagation()
    p.store.select(p.entry.id, i)
    const t = e.currentTarget as Element
    t.setPointerCapture(e.pointerId)
    const x0 = e.clientX, y0 = e.clientY
    const pt0 = live.current[i].slice()
    const a0 = anchorOf(pt0), h0 = pathHandles(live.current, isClosed(p.value))[i]
    p.begin()
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - x0) / k, dy = (ev.clientY - y0) / k
      const cur = live.current.map((q) => q.slice())
      if (sign === 0) cur[i] = withAnchor(pt0, [q(a0[0] + dx, step), q(a0[1] + dy, step)])
      else cur[i] = [...a0, q(h0[0] + dx * sign, step), q(h0[1] + dy * sign, step)]
      p.set(cur)
    }
    const up = () => {
      t.removeEventListener('pointermove', move as any)
      t.removeEventListener('pointerup', up)
      t.removeEventListener('pointercancel', up)
      p.end()
    }
    t.addEventListener('pointermove', move as any)
    t.addEventListener('pointerup', up)
    t.addEventListener('pointercancel', up)
  }
  const a = pts[sel] && anchorOf(pts[sel]), h = H[sel]
  const explicit = !!(pts[sel] && handleOf(pts[sel]))
  const [ax, ay] = a ? X(a) : [0, 0]
  const hs = a && h ? handleSigns(sel, pts.length, isClosed(p.value)).map((s) => ({ s, xy: X([a[0] + h[0] * s, a[1] + h[1] * s]) })) : []
  return createPortal(
    <svg class="pathlayer" style={{ position: 'fixed', inset: 0, width: '100vw', height: '100vh', pointerEvents: 'none', zIndex: 2147482998, overflow: 'visible' }}>
      <rect x={p.rect.left} y={p.rect.top} width={p.rect.width} height={p.rect.height} fill="none" stroke="var(--accent)" stroke-opacity="0.35" stroke-dasharray="3 3" />
      <path d={d} fill="none" stroke="var(--accent)" stroke-width="1.5" />
      {hs.map((x) => <line key={'l' + x.s} x1={ax} y1={ay} x2={x.xy[0]} y2={x.xy[1]} stroke="var(--accent)" stroke-width="1" />)}
      {hs.map((x) => (
        <rect
          key={x.s}
          data-handle={x.s}
          x={x.xy[0] - 4}
          y={x.xy[1] - 4}
          width={8}
          height={8}
          rx={1.5}
          fill={explicit ? 'var(--accent)' : 'var(--bg)'}
          stroke="var(--accent)"
          stroke-width="1.5"
          style={{ pointerEvents: 'auto', cursor: 'move', touchAction: 'none' }}
          onPointerDown={(e) => startDrag(e as any, sel, x.s)}
          onDblClick={() => p.set(live.current.map((q, j) => (j === sel ? anchorOf(q) : q)))}
        />
      ))}
      {pts.map((pt, i) => {
        const [x, y] = X(anchorOf(pt))
        const on = i === sel
        return (
          <g key={i}>
            {on && <circle cx={x} cy={y} r={10} fill="none" stroke="var(--accent)" stroke-opacity="0.35" stroke-width="1.5" />}
            <circle
              data-anchor={i}
              cx={x}
              cy={y}
              r={on ? 5.5 : 4.5}
              fill={on ? 'var(--accent)' : 'var(--bg)'}
              stroke="var(--accent)"
              stroke-width="1.5"
              style={{ pointerEvents: 'auto', cursor: 'grab', touchAction: 'none' }}
              onPointerDown={(e) => startDrag(e as any, i, 0)}
              onDblClick={() => handleOf(live.current[i]) && p.set(live.current.map((q, j) => (j === i ? anchorOf(q) : q)))}
            />
          </g>
        )
      })}
    </svg>,
    p.root,
  )
}

const SCENE_CSS = `
.panel, .pill { opacity: 0 !important; transform: translateY(10px) scale(0.98) !important; pointer-events: none !important; transition: opacity 180ms ease, transform 220ms cubic-bezier(.2,.8,.2,1) !important; }
.scenebar { position: fixed; top: 14px; left: 50%; transform: translateX(-50%); z-index: 2147483000; display: flex; align-items: center; gap: 4px; height: 40px; padding: 0 5px 0 14px; border-radius: 12px;
  background: color-mix(in oklab, var(--bg) 78%, transparent); -webkit-backdrop-filter: blur(14px) saturate(1.4); backdrop-filter: blur(14px) saturate(1.4); box-shadow: var(--shadow); animation: scenein 240ms cubic-bezier(.2,.8,.2,1) both; }
.scenebar .title { font-weight: 550; margin-right: 8px; }
.scenebar .btn { height: 30px; }
@keyframes scenein { from { opacity: 0; transform: translate(-50%, -6px); } to { opacity: 1; transform: translate(-50%, 0); } }
@media (prefers-reduced-motion: reduce) { .scenebar { animation: none; } }
`

/** In-scene editing: the panel steps aside and a thin bar stays on top while you work in the live scene. */
function SceneBar(p: EditorProps & { onDone: () => void; onAdd: () => void; onRemove: () => void }) {
  const store = p.store as Store & { __save?: () => Promise<void> }
  const dirty = store.dirty().length > 0
  // the script tag and bookmarklet have no save server: Copy takes Save's place
  const standalone = !!(globalThis as any).__MINI_EDITOR_STANDALONE__
  const [copied, setCopied] = useState(0)
  return createPortal(
    <>
      <style>{SCENE_CSS}</style>
      <div class="scenebar" role="toolbar" aria-label={p.entry.id}>
        <span class="title">{p.entry.id}</span>
        <button class="icon" aria-label="Remove point" disabled={p.value.length <= 2} onClick={p.onRemove}><Icon.minus /></button>
        <button class="icon" aria-label="Add point" onClick={p.onAdd}><Icon.plus /></button>
        <button class="btn ghost" onClick={p.onDone}>Done</button>
        {standalone ? (
          <button class="btn" disabled={!dirty} onClick={() => copyPrompt(promptFor(store.dirty()), setCopied)} title="Copy a prompt for your agent">{copied ? 'Copied' : 'Copy'}</button>
        ) : (
          <button class="btn" disabled={!dirty} onClick={() => void store.__save?.()}>Save</button>
        )}
      </div>
    </>,
    p.root,
  )
}

export function PathEditor(p: EditorProps) {
  const pts: number[][] = p.value
  const is2d = pts[0] ? dimOf(pts[0]) === 2 : false
  const [stage, setStage] = useState(false)
  const [view, setView] = useState<ViewMode>(is2d ? '2d' : 'persp')
  const sel = p.store.selected === p.entry.id ? clamp(p.store.point, 0, pts.length - 1) : 0
  const { rect, el } = useElementRect(p.entry.id, is2d)
  const frame = is2d && el.current ? { w: el.current.offsetWidth, h: el.current.offsetHeight } : null
  const inScene = stage && !is2d && !!p.store.caps.r3f
  const addPoint = () => {
    const a = anchorOf(pts[pts.length - 1]), b = pts[pts.length - 2] ? anchorOf(pts[pts.length - 2]) : a.map((v) => v - 1)
    const np = a.map((v, i) => q(v + (v - b[i]) * 0.6, pathStep(pts).step))
    p.set([...pts, np])
    p.store.select(p.entry.id, pts.length)
  }
  const removePoint = () => {
    if (pts.length <= 2) return
    p.set(pts.filter((_, i) => i !== sel))
    p.store.select(p.entry.id, Math.max(0, sel - 1))
  }
  useEffect(() => {
    if (!stage) return
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setStage(false)
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [stage])
  useEffect(() => {
    const s = p.store
    if (inScene) {
      s.caps.scene = p.entry.id
      s.select(p.entry.id, sel)
      s.emit('scene', p.entry.id)
      return () => {
        if (s.caps.scene === p.entry.id) s.caps.scene = null
        s.emit('scene', null)
      }
    }
  }, [inScene])
  const views: [ViewMode, string][] = [['persp', '3D'], ['top', 'Top'], ['front', 'Front'], ['side', 'Side']]
  const anchor = pts[sel] ? anchorOf(pts[sel]) : null
  // When the path is drawn on its element or in the live scene, the drawer only steps through the
  // points and holds their numbers; the mini view stays as the fallback when there is nowhere else.
  const elsewhere = is2d ? !!(rect && el.current) : !!p.store.caps.r3f
  return (
    <>
      {elsewhere ? (
        <div class="pointbar" style={{ display: 'flex', alignItems: 'center', gap: 2, height: 28, margin: '2px 0 6px' }}>
          <span
            role="radiogroup"
            aria-label="Points"
            onKeyDown={(e) => {
              const d = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key as string]
              if (!d) return
              e.preventDefault()
              e.stopPropagation()
              // the store, not this render: the panel re-renders a frame later
              const now = p.store.selected === p.entry.id ? p.store.point : sel
              const i = clamp(now + d, 0, pts.length - 1)
              const host = e.currentTarget as HTMLElement
              p.store.select(p.entry.id, i)
              // the dot is already there: focus it now, so a key pressed before the next frame steps on from it
              host.querySelector<HTMLElement>(`[data-point="${i}"]`)?.focus()
            }}
            style={{ display: 'flex', alignItems: 'center', flex: 1, flexWrap: 'wrap', gap: 0 }}>
            {pts.map((_, i) => (
              <button
                key={i}
                role="radio"
                aria-checked={i === sel}
                tabIndex={i === sel ? 0 : -1}
                aria-label={`Point ${i + 1}`}
                data-point={i}
                onClick={() => p.store.select(p.entry.id, i)}
                style={{ width: 18, height: 24, padding: 0, border: 0, background: 'none', display: 'grid', placeItems: 'center', cursor: 'pointer' }}
              >
                <span style={{ width: i === sel ? 8 : 6, height: i === sel ? 8 : 6, borderRadius: 5, background: i === sel ? 'var(--accent)' : 'transparent', boxShadow: `inset 0 0 0 1.25px ${i === sel ? 'var(--accent)' : 'var(--muted)'}`, transition: 'all 160ms cubic-bezier(.2,.8,.2,1)' }} />
              </button>
            ))}
          </span>
          <button class="icon" style={{ width: 24, height: 24 }} disabled={pts.length <= 2} aria-label="Remove point" onClick={removePoint}><Icon.minus /></button>
          <button class="icon" style={{ width: 24, height: 24 }} aria-label="Add point" onClick={addPoint}><Icon.plus /></button>
          {!is2d && (
            <button class="icon" style={{ width: 24, height: 24 }} onClick={() => setStage(true)} aria-label="Edit in scene" title="Edit in scene">
              <Icon.expand />
            </button>
          )}
        </div>
      ) : (
        <>
          {!is2d && <Seg value={view} options={views} onChange={setView} />}
          <div style={{ position: 'relative' }}>
            <PathView {...p} height={196} mode={view} onMode={setView} frame={frame} />
            <button class="icon" style={{ position: 'absolute', top: 4, right: 4 }} onClick={() => setStage(true)} aria-label="Expand">
              <Icon.expand />
            </button>
            <span style={{ position: 'absolute', bottom: 4, right: 4, display: 'flex', gap: 2 }}>
              <button class="icon" style={{ width: 24, height: 24 }} disabled={pts.length <= 2} aria-label="Remove point" onClick={removePoint}><Icon.minus /></button>
              <button class="icon" style={{ width: 24, height: 24 }} aria-label="Add point" onClick={addPoint}><Icon.plus /></button>
            </span>
          </div>
        </>
      )}
      {anchor && (
        <VecFields value={anchor} defaults={nums(p.entry.saved?.[sel]) ? anchorOf(p.entry.saved[sel]) : undefined} step={Math.max(0.01, pathStep(pts).step)} range={Math.max(4, pathStep(pts).ext / 2)} begin={p.begin} end={p.end} onChange={(v) => p.set(pts.map((pt, i) => (i === sel ? withAnchor(pt, v) : pt)))} />
      )}
      {is2d && rect && el.current && <PathOnElement {...p} rect={rect} el={el.current} />}
      {inScene && <SceneBar {...p} onDone={() => setStage(false)} onAdd={addPoint} onRemove={removePoint} />}
      {stage &&
        !inScene &&
        createPortal(
          <div class="stage" style={{ background: 'color-mix(in oklab, var(--bg) 72%, transparent)', WebkitBackdropFilter: 'blur(10px)', backdropFilter: 'blur(10px)' }}>
            <div class="sh" style={{ background: 'transparent' }}>
              <span class="title">{p.entry.id}</span>
              {!is2d && <div style={{ width: 220 }}><Seg value={view} options={views} onChange={setView} /></div>}
              <button class="icon" onClick={() => setStage(false)} aria-label="Close">
                <Icon.close />
              </button>
            </div>
            <PathView {...p} height="100%" mode={view} onMode={setView} frame={frame} big clear />
          </div>,
          p.root,
        )}
    </>
  )
}
