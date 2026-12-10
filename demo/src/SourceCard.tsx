// The film's end card: the lines Save just wrote, as real source, one row per point, with the
// numbers that changed underlined. Rows rise in one after another.
const fmt = (v: number) => String(Number(v.toFixed(3)))

export function SourceCard({ before, after }: { before: number[][]; after: number[][] }) {
  return (
    <div className="source" aria-label="Saved source">
      <div className="sourcehead">
        <span>src/tuned.ts</span>
        <span className="saved">Saved</span>
      </div>
      <pre className="mono">
        <div className="sl" style={{ animationDelay: '0ms' }}>
          <span className="k">path</span>: tune(<span className="str">'carousel.path'</span>, path([
        </div>
        {after.map((p, i) => (
          <div key={i} className="sl" style={{ animationDelay: `${60 + i * 55}ms` }}>
            {'  ['}
            {p.map((v, d) => {
              const changed = before[i]?.[d] === undefined || fmt(before[i][d]) !== fmt(v)
              return (
                <span key={d}>
                  {d > 0 && ', '}
                  <span className={changed ? 'num chg' : 'num'}>{fmt(v)}</span>
                </span>
              )
            })}
            {'],'}
          </div>
        ))}
        <div className="sl" style={{ animationDelay: `${60 + after.length * 55}ms` }}>{'])),'}</div>
      </pre>
    </div>
  )
}
