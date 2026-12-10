import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { formatColor, formatGradient, oklchToRgb, parseColor, parseGradient, toGamut, type Format, type Oklch } from '../color'
import { Bar, clamp, useCanvas, useDrag, zoomOf } from '../ui'
import type { EditorProps } from './types'

const CMAX = 0.37
/** Track insets, in CSS px: the thumbs' radius, so a thumb at either end sits whole inside its track. */
const PLANE_IN = 8
const HUE_IN = 7

// Fast OKLCH plane: inline Oklab -> linear sRGB and a gamma lookup table, no allocations per pixel.
const GAMMA = (() => {
  const n = 4096
  const t = new Float32Array(n + 1)
  for (let i = 0; i <= n; i++) {
    const c = i / n
    t[i] = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055
  }
  return t
})()
const enc = (c: number) => (c <= 0 ? 0 : c >= 1 ? 255 : GAMMA[(c * 4096) | 0] * 255)
const LIN = new Float64Array(3)
function linRgb(L: number, A: number, B: number) {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3
  LIN[0] = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s
  LIN[1] = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s
  LIN[2] = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
  return LIN
}
const fits = (o: Float64Array) => o[0] >= -1e-7 && o[0] <= 1.000001 && o[1] >= -1e-7 && o[1] <= 1.000001 && o[2] >= -1e-7 && o[2] <= 1.000001

/** Paint the lightness x chroma plane at hue `h` into a W x H device-pixel image. The gamut edge is a 1px smooth ramp.
 * The value range maps to the track inset by `I` device px; the margins repeat the edge values. */
function paintPlane(W: number, H: number, h: number, dpr: number, base: [number, number, number], I: number) {
  const img = new ImageData(W, H)
  const d = img.data
  const ca = Math.cos((h * Math.PI) / 180), sa = Math.sin((h * Math.PI) / 180)
  const light = base[0] + base[1] + base[2] > 382
  const P = 8 * dpr // hatch period in device px
  const hw = Math.max(0.75, dpr * 0.6) // half-width of the edge ramp
  const TW = Math.max(1, W - 2 * I), TH = Math.max(1, H - 2 * I)
  for (let y = 0; y < H; y++) {
    const L = 1 - Math.min(1, Math.max(0, (y + 0.5 - I) / TH))
    // the largest in-gamut chroma on this row
    let lo = 0, hi = CMAX
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2
      if (fits(linRgb(L, mid * ca, mid * sa))) lo = mid
      else hi = mid
    }
    // in the top and bottom margins the white and black tips run on to the corners, so the inset leaves no step
    const yc = y + 0.5
    const edge = yc < I ? yc : yc > H - I ? H - yc : I + (lo / CMAX) * TW
    const o = linRgb(L, lo * ca, lo * sa)
    const er = enc(o[0]), eg = enc(o[1]), eb = enc(o[2])
    // out of gamut: the edge colour washed into the panel colour
    const wr = base[0] + (er - base[0]) * 0.22, wg = base[1] + (eg - base[1]) * 0.22, wb = base[2] + (eb - base[2]) * 0.22
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4
      const dist = x + 0.5 - edge // device px past the edge
      const u = (dist + hw) / (2 * hw)
      const t = u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u) // smoothstep across ~1 CSS px
      let r = 0, g = 0, b = 0
      if (t < 1) {
        const ch = Math.min(Math.min(1, Math.max(0, (x + 0.5 - I) / TW)) * CMAX, lo)
        const c = linRgb(L, ch * ca, ch * sa)
        r = enc(c[0])
        g = enc(c[1])
        b = enc(c[2])
      }
      if (t > 0) {
        const tri = Math.abs((((x + y) % P) / P) - 0.5) * 2
        const sv = Math.min(1, Math.max(0, (tri - 0.5) * P * 0.3536 + 0.5))
        const k = light ? 1 - 0.05 * sv : 1 + 0.12 * sv
        const add = light ? 0 : 3 * sv
        r = r * (1 - t) + Math.min(255, wr * k + add) * t
        g = g * (1 - t) + Math.min(255, wg * k + add) * t
        b = b * (1 - t) + Math.min(255, wb * k + add) * t
      }
      d[i] = r
      d[i + 1] = g
      d[i + 2] = b
      d[i + 3] = 255
    }
  }
  return img
}

function parseRgb(s: string): [number, number, number] {
  const m = /^#([0-9a-f]{6})$/i.exec(s.trim())
  if (m) return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)]
  const n = s.match(/[\d.]+/g)
  return n && n.length >= 3 ? [+n[0], +n[1], +n[2]] : [255, 255, 255]
}

/** OKLCH picker: lightness x chroma plane at the current hue, plus a hue strip. */
export function ColorPicker(p: { color: Oklch; onChange: (c: Oklch) => void; begin: () => void; end: () => void; def?: Oklch }) {
  const c = p.color
  const cache = useRef<{ key: string; cv: OffscreenCanvas } | null>(null)
  const plane = useCanvas(
    (ctx, w, h, dpr) => {
      const W = Math.round(w * dpr), H = Math.round(h * dpr)
      const el = plane.ref.current!
      const base = getComputedStyle(el).getPropertyValue('--bg').trim() || '#ffffff'
      const I = Math.round(PLANE_IN * dpr)
      const key = `${c.h}|${W}|${H}|${base}|${I}`
      if (cache.current?.key !== key) {
        const cv = cache.current?.cv.width === W && cache.current.cv.height === H ? cache.current.cv : new OffscreenCanvas(W, H)
        cv.getContext('2d')!.putImageData(paintPlane(W, H, c.h, dpr, parseRgb(base), I), 0, 0)
        cache.current = { key, cv }
      }
      // ImageData ignores the transform: the cached image is at device scale, drawn 1:1.
      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.drawImage(cache.current.cv, 0, 0)
      ctx.restore()
    },
    [c.h],
  )
  const hue = useCanvas(
    (ctx, w, h) => {
      // the hue track is inset by the thumb radius so the thumb never hangs past the strip
      for (let x = 0; x < w; x++) {
        const rgb = oklchToRgb(toGamut({ l: 0.75, c: 0.14, h: clamp((x - HUE_IN) / (w - 2 * HUE_IN), 0, 1) * 360, a: 1 }))
        ctx.fillStyle = `rgb(${rgb.map((v) => clamp(v, 0, 1) * 255).join(',')})`
        ctx.fillRect(x, 0, 1.5, h)
      }
    },
    [],
  )
  useEffect(() => {
    // repaint when the theme flips: the out-of-gamut wash follows the panel colour
    const me = plane.ref.current?.closest('.me')
    if (!me) return
    const mo = new MutationObserver(() => plane.paint())
    mo.observe(me, { attributes: true, attributeFilter: ['data-theme'] })
    return () => mo.disconnect()
  }, [])
  const fromPlane = (e: PointerEvent) => {
    const r = plane.ref.current!.getBoundingClientRect()
    const inset = PLANE_IN * zoomOf(plane.ref.current)
    p.onChange({
      ...c,
      c: Number((clamp((e.clientX - r.left - inset) / (r.width - 2 * inset), 0, 1) * CMAX).toFixed(4)),
      l: Number((1 - clamp((e.clientY - r.top - inset) / (r.height - 2 * inset), 0, 1)).toFixed(4)),
    })
  }
  const fromHue = (e: PointerEvent) => {
    const r = hue.ref.current!.getBoundingClientRect()
    const inset = HUE_IN * zoomOf(hue.ref.current)
    p.onChange({ ...c, h: Number((clamp((e.clientX - r.left - inset) / (r.width - 2 * inset), 0, 1) * 360).toFixed(1)) })
  }
  const focus = (e: PointerEvent) => (e.currentTarget as HTMLElement).focus({ preventScroll: true })
  const dPlane = useDrag({ onStart: (e) => (focus(e), p.begin(), fromPlane(e)), onMove: (_x, _y, e) => fromPlane(e), onEnd: () => p.end() })
  const dHue = useDrag({ onStart: (e) => (focus(e), p.begin(), fromHue(e)), onMove: (_x, _y, e) => fromHue(e), onEnd: () => p.end() })
  // Arrow keys nudge (Shift x10), one history step each.
  // quick key repeats read the colour they last wrote, not the last render
  const live = useRef(c)
  live.current = c
  const nudge = (next: Oklch) => {
    live.current = next
    p.begin()
    p.onChange(next)
    p.end()
  }
  const onPlaneKey = (e: KeyboardEvent) => {
    const c = live.current
    const k = e.shiftKey ? 10 : 1
    const dc = e.key === 'ArrowRight' ? 0.002 : e.key === 'ArrowLeft' ? -0.002 : 0
    const dl = e.key === 'ArrowUp' ? 0.005 : e.key === 'ArrowDown' ? -0.005 : 0
    if (!dc && !dl) return
    e.preventDefault()
    e.stopPropagation()
    nudge({ ...c, c: Number(clamp(c.c + dc * k, 0, CMAX).toFixed(4)), l: Number(clamp(c.l + dl * k, 0, 1).toFixed(4)) })
  }
  const onHueKey = (e: KeyboardEvent) => {
    const c = live.current
    const k = e.shiftKey ? 10 : 1
    let h: number | null = null
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') h = c.h + k
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') h = c.h - k
    else if (e.key === 'Home') h = 0
    else if (e.key === 'End') h = 360
    if (h === null) return
    e.preventDefault()
    e.stopPropagation()
    nudge({ ...c, h: Number(clamp(h, 0, 360).toFixed(1)) })
  }
  const hueRgb = oklchToRgb(toGamut({ l: 0.75, c: 0.14, h: c.h, a: 1 })).map((v) => Math.round(clamp(v, 0, 1) * 255))
  return (
    <>
      {/* the thumbs sit in a layer above their tracks, inset by their radius, so they are never clipped */}
      <div class="plane">
        <canvas
          ref={plane.ref}
          class="canvas"
          style={{ height: 132, cursor: 'crosshair' }}
          tabIndex={0}
          role="slider"
          aria-label="Lightness and chroma"
          aria-valuemin={0}
          aria-valuemax={1}
          aria-valuenow={c.l}
          aria-valuetext={`L ${c.l.toFixed(3)}, C ${c.c.toFixed(3)}`}
          onKeyDown={onPlaneKey}
          {...dPlane}
        />
        <i class="knob" style={{ left: `calc(${PLANE_IN}px + (100% - ${2 * PLANE_IN}px) * ${clamp(c.c / CMAX, 0, 1)})`, top: `calc(${PLANE_IN}px + (100% - ${2 * PLANE_IN}px) * ${clamp(1 - c.l, 0, 1)})` }} />
      </div>
      <div class="huebar">
        <canvas
          ref={hue.ref}
          class="canvas"
          style={{ height: 14, borderRadius: 7 }}
          tabIndex={0}
          role="slider"
          aria-label="Hue"
          aria-valuemin={0}
          aria-valuemax={360}
          aria-valuenow={c.h}
          aria-valuetext={`${c.h.toFixed(1)}°`}
          onKeyDown={onHueKey}
          {...dHue}
        />
        <i class="knob" style={{ left: `calc(${HUE_IN}px + (100% - ${2 * HUE_IN}px) * ${clamp(c.h / 360, 0, 1)})`, top: '50%', background: `rgb(${hueRgb.join(',')})` }} />
      </div>
      <div class="grid3">
        <Bar label="L" free range={1} min={0} max={1} step={0.001} value={c.l} def={p.def?.l} onBegin={p.begin} onEnd={p.end} onChange={(l) => p.onChange({ ...c, l })} />
        <Bar label="C" free range={0.4} min={0} max={0.4} step={0.001} value={c.c} def={p.def?.c} onBegin={p.begin} onEnd={p.end} onChange={(ch) => p.onChange({ ...c, c: ch })} />
        <Bar label="H" free range={360} min={0} max={360} step={0.1} value={c.h} def={p.def?.h} onBegin={p.begin} onEnd={p.end} onChange={(h) => p.onChange({ ...c, h: ((h % 360) + 360) % 360 })} />
      </div>
    </>
  )
}

export function ColorEditor(p: EditorProps) {
  const parsed = useMemo(() => parseColor(p.value), [p.value])
  const savedColor = useMemo(() => (typeof p.entry.saved === 'string' ? parseColor(p.entry.saved)?.c : undefined), [p.entry.saved])
  // Keep full precision while dragging; the string is the saved form.
  const [live, setLive] = useState<{ c: Oklch; s: string } | null>(null)
  const format: Format = parsed?.format ?? 'hex'
  const color = live && live.s === p.value ? live.c : parsed?.c ?? { l: 0.5, c: 0, h: 0, a: 1 }
  const onChange = (c: Oklch) => {
    const s = formatColor(c, format)
    setLive({ c, s })
    p.set(s)
  }
  return (
    <>
      <ColorPicker color={color} onChange={onChange} begin={p.begin} end={p.end} def={savedColor} />
      <div style={{ display: 'flex', gap: 6 }}>
        <div style={{ width: 28, height: 28, borderRadius: 7, background: p.value, boxShadow: 'inset 0 0 0 1px var(--line)', flex: 'none' }} />
        <input
          class="text mono"
          value={p.value}
          onKeyDown={(e) => e.stopPropagation()}
          onChange={(e) => {
            const v = (e.target as HTMLInputElement).value.trim()
            if (parseColor(v)) p.set(v)
          }}
        />
      </div>
    </>
  )
}

const STOP = 14 // stop handle size
const INSET = STOP / 2 + 4 // track inset: the handle radius plus its ring, so stops never hang past the bar

export function GradientEditor(p: EditorProps) {
  const g = useMemo(() => parseGradient(p.value), [p.value])
  const [sel, setSel] = useState(0)
  const bar = useRef<HTMLDivElement>(null)
  const dragIdx = useRef(0)
  const posAt = (clientX: number) => {
    const r = bar.current!.getBoundingClientRect()
    const inset = INSET * zoomOf(bar.current)
    return Number(clamp((clientX - r.left - inset) / (r.width - 2 * inset), 0, 1).toFixed(3))
  }
  const drag = useDrag({
    onStart: (e) => {
      const t = e.target as HTMLElement
      const i = t.getAttribute('data-stop')
      if (i === null) return false
      t.focus()
      dragIdx.current = +i
      setSel(+i)
      p.begin()
    },
    onMove: (_dx, _dy, e) => {
      if (!g) return
      const pos = posAt(e.clientX)
      const stops = g.stops.map((s, i) => (i === dragIdx.current ? { ...s, pos } : s))
      p.set(formatGradient({ ...g, stops }))
    },
    onEnd: () => p.end(),
  })
  if (!g) return <div class="sub">Unsupported gradient</div>
  const cur = Math.min(sel, g.stops.length - 1)
  const stop = g.stops[cur]
  const parsed = parseColor(stop.color)
  const angle = parseFloat(g.angle) || 180
  const sorted = [...g.stops].sort((a, b) => a.pos - b.pos)
  const preview = p.value.replace(/^(repeating-)?(radial|conic)-gradient\([^,]*,/, 'linear-gradient(90deg,').replace(/(-?\d+(\.\d+)?)deg/, '90deg')
  const onStopKey = (e: KeyboardEvent, i: number) => {
    if ((e.key === 'Backspace' || e.key === 'Delete') && g.stops.length > 2) {
      e.preventDefault()
      e.stopPropagation()
      const stops = g.stops.filter((_, j) => j !== i)
      const next = Math.min(i, stops.length - 1)
      setSel(next)
      p.set(formatGradient({ ...g, stops }))
      requestAnimationFrame(() => (bar.current?.parentElement?.querySelector(`[data-stop="${next}"]`) as HTMLElement | null)?.focus())
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      e.stopPropagation()
      const d = (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 0.1 : 0.01)
      const stops = g.stops.map((s, j) => (j === i ? { ...s, pos: Number(clamp(s.pos + d, 0, 1).toFixed(3)) } : s))
      p.set(formatGradient({ ...g, stops }))
    }
  }
  return (
    <>
      <div class="gstops" {...drag}>
        <div
          ref={bar}
          class="gbar"
          // the ends outside the inset track hold the end colours, exactly what the gradient shows there
          style={{ background: `linear-gradient(90deg, ${sorted[0].color} 50%, ${sorted[sorted.length - 1].color} 50%)` }}
          onDblClick={(e) => {
            const stops = [...g.stops, { color: stop.color, pos: posAt(e.clientX) }].sort((a, b) => a.pos - b.pos)
            p.set(formatGradient({ ...g, stops }))
          }}
        >
          <div style={{ position: 'absolute', inset: `0 ${INSET}px`, background: preview }} />
        </div>
        {g.stops.map((s, i) => (
          <div
            key={i}
            class="gstop"
            data-stop={i}
            data-on={i === cur}
            tabIndex={0}
            role="slider"
            aria-label={`Stop ${i + 1}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(s.pos * 100)}
            onFocus={() => setSel(i)}
            onKeyDown={(e) => onStopKey(e, i)}
            style={{ left: `calc(${INSET}px + (100% - ${2 * INSET}px) * ${s.pos})`, background: s.color }}
          />
        ))}
      </div>
      {parsed && (
        <ColorPicker
          color={parsed.c}
          begin={p.begin}
          end={p.end}
          onChange={(c) => {
            const stops = g.stops.map((s, i) => (i === cur ? { ...s, color: formatColor(c, parsed.format) } : s))
            p.set(formatGradient({ ...g, stops }))
          }}
        />
      )}
      {g.type.includes('linear') && (
        <Bar label="Angle" value={angle} def={typeof p.entry.saved === 'string' ? parseFloat(parseGradient(p.entry.saved)?.angle ?? '') || undefined : undefined} min={0} max={360} step={1} suffix="°" onBegin={p.begin} onEnd={p.end} onChange={(a) => p.set(formatGradient({ ...g, angle: `${a}deg` }))} />
      )}
    </>
  )
}
