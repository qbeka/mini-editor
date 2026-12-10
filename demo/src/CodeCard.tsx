// The source of tuned.ts, before and after, with changed lines marked.
import { useMemo } from 'react'

function lcs(a: string[], b: string[]) {
  const n = a.length, m = b.length
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
  const keepA = new Set<number>(), keepB = new Set<number>()
  let i = 0, j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) keepA.add(i++), keepB.add(j++)
    else if (dp[i + 1][j] >= dp[i][j + 1]) i++
    else j++
  }
  return { keepA, keepB }
}

const TOKEN = /('[^']*'|"[^"]*")|(-?\b\d+(?:\.\d+)?\b)|(\b(?:export|function|return|const|import|from)\b)/g

function Line({ text }: { text: string }) {
  const parts: any[] = []
  let last = 0
  for (const m of text.matchAll(TOKEN)) {
    if (m.index! > last) parts.push(text.slice(last, m.index))
    const cls = m[1] ? 'str' : m[2] ? 'num' : 'kw'
    parts.push(<span key={m.index} className={cls}>{m[0]}</span>)
    last = m.index! + m[0].length
  }
  parts.push(text.slice(last))
  return <>{parts}</>
}

/** The hooks in tuned.ts exactly as written (no lines dropped or shortened), dedented by their common indent. */
export function excerpt(src: string) {
  const lines = src.split('\n')
  const start = lines.findIndex((l) => l.startsWith('export function'))
  const body = lines.slice(start).filter((l) => l.trim() !== '')
  const ind = Math.min(...body.map((l) => /^ */.exec(l)![0].length))
  return body.map((l) => l.slice(ind))
}

export function CodeCard({ before, after, side, animate }: { before: string; after: string; side: 'before' | 'after'; animate?: boolean }) {
  const { a, b, keepA, keepB } = useMemo(() => {
    const a = excerpt(before), b = excerpt(after)
    return { a, b, ...lcs(a, b) }
  }, [before, after])
  const lines = side === 'before' ? a : b
  const keep = side === 'before' ? keepA : keepB
  let changed = 0
  return (
    <div className={`code ${side}`} onPointerDown={(e) => e.stopPropagation()}>
      <div className="codehead">
        <span>src/tuned.ts</span>
      </div>
      <pre className="mono">
        {lines.map((l, i) => {
          const ch = !keep.has(i)
          const delay = ch ? changed++ * 45 : 0
          return (
            <div key={i} className={ch ? 'cl ch' : 'cl'} style={ch && animate ? { animationDelay: `${300 + delay}ms` } : undefined}>
              <Line text={l} />
            </div>
          )
        })}
      </pre>
    </div>
  )
}
