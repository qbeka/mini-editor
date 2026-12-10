import { oklchToRgb, rgbToOklch, type Oklch } from '../color'
import type { ComponentChildren } from 'preact'
import { Bar, Icon } from '../ui'
import { nums, VecFields } from './basic'
import { ColorPicker } from './color'
import type { EditorProps } from './types'
import { CameraView } from './camera'

const DEG = 180 / Math.PI
const r4 = (v: number) => Number(v.toFixed(4))

function Label({ children, extra }: { children: string; extra?: ComponentChildren }) {
  return (
    <div class="sub">
      <span>{children}</span>
      {extra}
    </div>
  )
}

export function TransformEditor(p: EditorProps) {
  const t = p.value
  const sv = p.entry.saved ?? {}
  return (
    <>
      <Label>Position</Label>
      <VecFields value={t.position} defaults={nums(sv.position)} range={4} step={0.01} begin={p.begin} end={p.end} onChange={(v) => p.set({ ...t, position: v })} />
      <Label>Rotation</Label>
      <VecFields value={t.rotation.map((r: number) => Number((r * DEG).toFixed(1)))} defaults={nums(sv.rotation)?.map((r) => Number((r * DEG).toFixed(1)))} range={180} step={0.5} suffix="°" begin={p.begin} end={p.end} onChange={(v) => p.set({ ...t, rotation: v.map((d) => r4(d / DEG)) })} />
      <Label>Scale</Label>
      <VecFields value={t.scale} defaults={nums(sv.scale)} range={2} step={0.01} begin={p.begin} end={p.end} onChange={(v) => p.set({ ...t, scale: v })} />
    </>
  )
}

export function CameraEditor(p: EditorProps) {
  const c = p.value
  return (
    <>
      <CameraView {...p} />
      <Label
        extra={
          p.store.caps.r3f && (
            <button class="icon sm" onClick={() => p.store.emit('camera:grab', p.entry.id)} aria-label="Use current view" title="Use current view">
              <Icon.view />
            </button>
          )
        }
      >
        Position
      </Label>
      <VecFields value={c.position} defaults={nums(p.entry.saved?.position)} range={8} step={0.01} begin={p.begin} end={p.end} onChange={(v) => p.set({ ...c, position: v })} />
      <Label>Target</Label>
      <VecFields value={c.target} defaults={nums(p.entry.saved?.target)} range={8} step={0.01} begin={p.begin} end={p.end} onChange={(v) => p.set({ ...c, target: v })} />
      <Bar label="FOV" value={c.fov} def={typeof p.entry.saved?.fov === 'number' ? p.entry.saved.fov : undefined} min={10} max={120} step={0.5} suffix="°" onBegin={p.begin} onEnd={p.end} onChange={(fov) => p.set({ ...c, fov })} />
    </>
  )
}

const isColorKey = (k: string) => /colou?r|tint|albedo/i.test(k)

export function UniformsEditor(p: EditorProps) {
  const u = p.value as Record<string, { value: any }>
  const setU = (k: string, v: any) => p.set({ ...u, [k]: { value: v } })
  const saved = (k: string) => (p.entry.saved as Record<string, { value: any }> | undefined)?.[k]?.value
  return (
    <>
      {Object.keys(u).map((k) => {
        const v = u[k].value
        if (typeof v === 'number') return <Bar key={k} label={k} value={v} def={typeof saved(k) === 'number' ? saved(k) : undefined} onBegin={p.begin} onEnd={p.end} onChange={(nv) => setU(k, nv)} />
        if (Array.isArray(v) && v.length === 3 && isColorKey(k)) {
          const c: Oklch = rgbToOklch(v[0], v[1], v[2])
          return (
            <div key={k} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <Label>{k}</Label>
              <ColorPicker color={c} begin={p.begin} end={p.end} onChange={(nc) => setU(k, oklchToRgb(nc).map((x) => r4(Math.min(1, Math.max(0, x)))))} />
            </div>
          )
        }
        if (Array.isArray(v))
          return (
            <div key={k} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <Label>{k}</Label>
              <VecFields value={v} defaults={nums(saved(k))} begin={p.begin} end={p.end} onChange={(nv) => setU(k, nv)} />
            </div>
          )
        return null
      })}
    </>
  )
}
