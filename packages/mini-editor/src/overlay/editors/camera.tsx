// A picture of the camera, not just its numbers: an orbit view with the ground, the frustum aimed at
// the target, and the eye and target as handles you drag across the ground.
import { useRef, useState } from 'preact/hooks'
import { fit, gridStep, makeProjector } from './path'
import type { EditorProps } from './types'

type V3 = [number, number, number]
const W = 264, H = 150
const sub = (a: number[], b: number[]): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a: number[], b: number[]): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const mul = (a: number[], k: number): V3 => [a[0] * k, a[1] * k, a[2] * k]
const cross = (a: number[], b: number[]): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}
const r2 = (v: number) => Number(v.toFixed(2))

/** The four corners of the view rectangle at the target's distance. */
export function frustumCorners(position: number[], target: number[], fov: number, aspect: number): V3[] {
  const f = norm(sub(target, position))
  const d = Math.hypot(...sub(target, position))
  const up: V3 = Math.abs(f[1]) > 0.99 ? [0, 0, -1] : [0, 1, 0]
  const r = norm(cross(f, up)), u = cross(r, f)
  const hh = Math.tan((fov * Math.PI) / 360) * d, hw = hh * aspect
  const c = add(position, mul(f, d))
  return [add(add(c, mul(r, -hw)), mul(u, hh)), add(add(c, mul(r, hw)), mul(u, hh)), add(add(c, mul(r, hw)), mul(u, -hh)), add(add(c, mul(r, -hw)), mul(u, -hh))]
}

export function CameraView(p: EditorProps) {
  const c = p.value as { position: number[]; target: number[]; fov: number }
  const aspect = typeof innerWidth === 'number' && innerHeight ? innerWidth / innerHeight : 16 / 9
  const corners = frustumCorners(c.position, c.target, c.fov, aspect)
  const ground = Math.min(0, c.position[1], c.target[1], ...corners.map((k) => k[1])) - 0.25
  const frozen = useRef<ReturnType<typeof fit> | null>(null)
  const [drag, setDrag] = useState<null | 'position' | 'target'>(null)
  const cam = frozen.current ?? fit([c.position, c.target, ...corners, [c.target[0], ground, c.target[2]]], 'persp', W, H)
  if (!frozen.current) {
    // look from the side of the camera's line of sight, a little above, so eye, frustum and target separate
    const dir = sub(c.target, c.position)
    cam.yaw = Math.atan2(dir[0], dir[2]) + Math.PI * 0.62
    cam.pitch = 0.5
    cam.target = mul(add(c.position, c.target), 0.5)
    const halfW = Math.hypot(...sub(corners[0], corners[1])) / 2
    cam.dist = (Math.hypot(...dir) + halfW) * 1.9 + 0.5
  }
  const P = makeProjector(cam, W, H)
  const seg = (a: number[], b: number[]) => P.segment(a, b)
  const line = (a: number[], b: number[], k: string, attrs: Record<string, any>) => {
    const s = seg(a, b)
    return s ? <line key={k} x1={s[0]} y1={s[1]} x2={s[2]} y2={s[3]} {...attrs} /> : null
  }
  // ground grid around the target
  const step = gridStep(P.ppu(c.target)) * 2
  const gx = Math.round(c.target[0] / step) * step, gz = Math.round(c.target[2] / step) * step
  const grid: any[] = []
  for (let i = -6; i <= 6; i++) {
    grid.push(line([gx + i * step, ground, gz - 6 * step], [gx + i * step, ground, gz + 6 * step], 'x' + i, { stroke: 'var(--text)', 'stroke-opacity': i === 0 ? 0.14 : 0.07 }))
    grid.push(line([gx - 6 * step, ground, gz + i * step], [gx + 6 * step, ground, gz + i * step], 'z' + i, { stroke: 'var(--text)', 'stroke-opacity': i === 0 ? 0.14 : 0.07 }))
  }
  const far = corners.map((k) => P.project(k))
  const eye = P.project(c.position), tgt = P.project(c.target)
  const onDown = (which: 'position' | 'target') => (e: PointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const svg = (e.currentTarget as SVGElement).ownerSVGElement!
    svg.setPointerCapture(e.pointerId)
    frozen.current = { ...cam, target: [...cam.target] as V3 }
    const FP = makeProjector(frozen.current, W, H)
    const start = c[which].slice()
    const box = svg.getBoundingClientRect()
    const k = W / box.width
    const hit = (ev: PointerEvent) => {
      const { o, d } = FP.ray((ev.clientX - box.left) * k, (ev.clientY - box.top) * k)
      if (Math.abs(d[1]) < 1e-4) return null
      const t = (start[1] - o[1]) / d[1]
      return t > 0 ? add(o, mul(d, t)) : null
    }
    const h0 = hit(e)
    if (!h0) return
    setDrag(which)
    p.begin()
    const move = (ev: PointerEvent) => {
      const h = hit(ev)
      if (!h) return
      const cur = p.value as typeof c
      p.set({ ...cur, [which]: [r2(start[0] + h[0] - h0[0]), start[1], r2(start[2] + h[2] - h0[2])] })
    }
    const up = () => {
      svg.removeEventListener('pointermove', move as any)
      svg.removeEventListener('pointerup', up)
      svg.removeEventListener('pointercancel', up)
      frozen.current = null
      setDrag(null)
      p.end()
    }
    svg.addEventListener('pointermove', move as any)
    svg.addEventListener('pointerup', up)
    svg.addEventListener('pointercancel', up)
  }
  // arrows move a handle across the ground: left/right along X, up/down along Z, Shift for 10x
  const nudge = (which: 'position' | 'target') => (e: KeyboardEvent) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (!d) return
    e.preventDefault()
    e.stopPropagation()
    // read the live value: two key presses can land before the next render
    const cur = (p.store.entries.get(p.entry.id)?.value ?? c) as typeof c
    const k = e.shiftKey ? 1 : 0.1, v = cur[which]
    p.begin()
    p.set({ ...cur, [which]: [r2(v[0] + d[0] * k), v[1], r2(v[2] + d[1] * k)] })
    p.end()
  }
  const dot = (at: [number, number] | null, which: 'position' | 'target', r: number) =>
    at && (
      <g data-cam={which} tabindex={0} role="slider" aria-label={which === 'position' ? 'Camera' : 'Target'} aria-valuetext={c[which].map((v) => r2(v)).join(', ')} class="camdot" style={{ cursor: drag ? 'grabbing' : 'grab', outline: 'none' }} onPointerDown={onDown(which) as any} onKeyDown={nudge(which) as any}>
        <circle cx={at[0]} cy={at[1]} r={11} fill="transparent" />
        <circle cx={at[0]} cy={at[1]} r={r + 1.5} fill="var(--bg)" />
        <circle cx={at[0]} cy={at[1]} r={r} fill={which === 'position' ? 'var(--accent)' : 'var(--bg)'} stroke="var(--accent)" stroke-width="1.5" />
      </g>
    )
  return (
    <svg class="camview" viewBox={`0 0 ${W} ${H}`} width="100%" height={H} style={{ display: 'block', borderRadius: 8, background: 'var(--sub)', boxShadow: 'inset 0 0 0 1px var(--line)', touchAction: 'none', marginBottom: 8 }}>
      {grid}
      {line(c.position, [c.position[0], ground, c.position[2]], 'dp', { stroke: 'var(--text)', 'stroke-opacity': 0.3, 'stroke-dasharray': '2 2' })}
      {line(c.target, [c.target[0], ground, c.target[2]], 'dt', { stroke: 'var(--text)', 'stroke-opacity': 0.3, 'stroke-dasharray': '2 2' })}
      {far.every(Boolean) && <polygon points={far.map((q) => q!.join(',')).join(' ')} fill="var(--accent)" fill-opacity="0.08" stroke="var(--accent)" stroke-width="1" />}
      {corners.map((k, i) => line(c.position, k, 'f' + i, { stroke: 'var(--accent)', 'stroke-opacity': 0.55, 'stroke-width': 1 }))}
      {line(c.position, c.target, 'axis', { stroke: 'var(--accent)', 'stroke-opacity': 0.35, 'stroke-dasharray': '3 3' })}
      {dot(tgt, 'target', 4)}
      {dot(eye, 'position', 4.5)}
    </svg>
  )
}
