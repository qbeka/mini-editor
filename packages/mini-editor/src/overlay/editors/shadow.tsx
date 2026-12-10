// box-shadow: a preview card, one dot per layer (add and remove), offset, blur and spread bars, inset, and
// the layer's colour on the OKLCH plane. The string keeps every layer; only the one in hand changes.
import { useMemo, useState } from 'preact/hooks'
import { formatColor, parseColor, type Format, type Oklch } from '../color'
import { formatShadow, parseShadow, type ShadowLayer } from '../../shadow'
import { Bar, Icon, Seg } from '../ui'
import { ColorPicker } from './color'
import type { EditorProps } from './types'

const NEW_LAYER: ShadowLayer = { inset: false, x: 0, y: 2, blur: 6, spread: 0, color: 'rgba(0, 0, 0, 0.08)' }

export function ShadowEditor(p: EditorProps) {
  const layers = useMemo(() => parseShadow(p.value) ?? [], [p.value])
  const saved = useMemo(() => (typeof p.entry.saved === 'string' ? parseShadow(p.entry.saved) : null), [p.entry.saved])
  const [cur, setCur] = useState(0)
  // keep full colour precision while dragging; the string is the saved form
  const [live, setLive] = useState<{ c: Oklch; s: string } | null>(null)
  if (!layers.length) return <div class="sub">Unsupported shadow</div>
  const i = Math.min(cur, layers.length - 1)
  const L = layers[i]
  const def = saved?.[i]
  const write = (next: ShadowLayer[]) => p.set(formatShadow(next))
  const put = (patch: Partial<ShadowLayer>) => write(layers.map((l, j) => (j === i ? { ...l, ...patch } : l)))
  const parsed = parseColor(L.color)
  const format: Format = parsed?.format ?? 'hex'
  const color = live && live.s === L.color ? live.c : parsed?.c ?? { l: 0, c: 0, h: 0, a: 1 }
  const bar = (key: 'x' | 'y' | 'blur' | 'spread', label: string, min?: number) => (
    <Bar
      label={label}
      value={L[key]}
      free
      range={40}
      min={min}
      step={1}
      suffix="px"
      def={def?.[key]}
      onBegin={p.begin}
      onEnd={p.end}
      onChange={(v) => put({ [key]: Math.round(v * 2) / 2 })}
    />
  )
  return (
    <>
      <div class="shprev" aria-hidden="true">
        <div style={{ boxShadow: p.value }} />
      </div>
      <div class="pointbar" style={{ display: 'flex', alignItems: 'center', gap: 2, height: 28, margin: '2px 0 6px' }}>
        <span
          role="radiogroup"
          aria-label="Layers"
          style={{ display: 'flex', alignItems: 'center', flex: 1, gap: 0 }}
          onKeyDown={(e) => {
            const d = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key as string]
            if (!d) return
            e.preventDefault()
            e.stopPropagation()
            const n = Math.max(0, Math.min(layers.length - 1, i + d))
            setCur(n)
            ;(e.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-layer="${n}"]`)?.focus()
          }}
        >
          {layers.map((_, j) => (
            <button
              key={j}
              role="radio"
              aria-checked={j === i}
              tabIndex={j === i ? 0 : -1}
              aria-label={`Layer ${j + 1}`}
              data-layer={j}
              onClick={() => setCur(j)}
              style={{ width: 18, height: 24, padding: 0, border: 0, background: 'none', display: 'grid', placeItems: 'center', cursor: 'pointer' }}
            >
              <span style={{ width: j === i ? 8 : 6, height: j === i ? 8 : 6, borderRadius: 5, background: j === i ? 'var(--accent)' : 'transparent', boxShadow: `inset 0 0 0 1.25px ${j === i ? 'var(--accent)' : 'var(--muted)'}`, transition: 'all 160ms cubic-bezier(.2,.8,.2,1)' }} />
            </button>
          ))}
        </span>
        <button
          class="icon"
          style={{ width: 24, height: 24 }}
          disabled={layers.length <= 1}
          aria-label="Remove layer"
          onClick={() => {
            p.begin()
            write(layers.filter((_, j) => j !== i))
            p.end()
            setCur(Math.max(0, i - 1))
          }}
        >
          <Icon.minus />
        </button>
        <button
          class="icon"
          style={{ width: 24, height: 24 }}
          disabled={layers.length >= 8}
          aria-label="Add layer"
          onClick={() => {
            p.begin()
            write([...layers, { ...NEW_LAYER }])
            p.end()
            setCur(layers.length)
          }}
        >
          <Icon.plus />
        </button>
      </div>
      <div class="grid2">
        {bar('x', 'X')}
        {bar('y', 'Y')}
        {bar('blur', 'Blur', 0)}
        {bar('spread', 'Spread')}
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', margin: '6px 0' }}>
        <Seg
          value={L.inset ? 'in' : 'out'}
          options={[['out', 'Outside'], ['in', 'Inset']]}
          onChange={(v) => {
            p.begin()
            put({ inset: v === 'in' })
            p.end()
          }}
        />
      </div>
      <ColorPicker
        color={color}
        def={def ? parseColor(def.color)?.c : undefined}
        begin={p.begin}
        end={p.end}
        onChange={(c) => {
          const s = formatColor(c, format)
          setLive({ c, s })
          put({ color: s })
        }}
      />
    </>
  )
}
