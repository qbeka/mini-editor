import { useState } from 'preact/hooks'
import { Bar } from '../ui'
import type { EditorProps } from './types'

const AX = ['x', 'y', 'z', 'w']

export function VecFields(p: { value: number[]; onChange: (v: number[]) => void; begin: () => void; end: () => void; step?: number; min?: number; max?: number; labels?: string[]; suffix?: string; range?: number; defaults?: number[] }) {
  const cls = p.value.length === 2 ? 'grid2' : p.value.length === 3 ? 'grid3' : 'grid4'
  return (
    <div class={cls}>
      {p.value.map((v, i) => (
        <Bar
          key={i}
          className={p.labels ? '' : `axis-${AX[i]}`}
          label={(p.labels ?? AX)[i].toUpperCase()}
          value={v}
          free
          range={p.range ?? 4}
          min={p.min}
          max={p.max}
          step={p.step ?? 0.01}
          suffix={p.suffix}
          def={p.defaults?.[i]}
          onBegin={p.begin}
          onEnd={p.end}
          onChange={(nv) => {
            const next = p.value.slice()
            next[i] = nv
            p.onChange(next)
          }}
        />
      ))}
    </div>
  )
}

export function VecEditor(p: EditorProps) {
  return <VecFields value={p.value} onChange={p.set} begin={p.begin} end={p.end} step={p.entry.opts.step} min={p.entry.opts.min} max={p.entry.opts.max} defaults={nums(p.entry.saved)} />
}

/** A saved literal as a number list, for label resets; undefined when it is not one. */
export const nums = (v: unknown): number[] | undefined => (Array.isArray(v) && v.every((x) => typeof x === 'number') ? v : undefined)

export function StringEditor(p: EditorProps) {
  return <input class="text" value={p.value} onInput={(e) => p.set((e.target as HTMLInputElement).value)} onKeyDown={(e) => e.stopPropagation()} />
}

export function JsonEditor(p: EditorProps) {
  const [text, setText] = useState(JSON.stringify(p.value, null, 2))
  const [bad, setBad] = useState(false)
  return (
    <textarea
      class="text mono"
      style={bad ? { boxShadow: 'inset 0 0 0 1px #d93036' } : undefined}
      value={text}
      onKeyDown={(e) => e.stopPropagation()}
      onInput={(e) => {
        const t = (e.target as HTMLTextAreaElement).value
        setText(t)
        try {
          p.set(JSON.parse(t))
          setBad(false)
        } catch {
          setBad(true)
        }
      }}
    />
  )
}
