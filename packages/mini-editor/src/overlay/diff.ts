// Turns a saved call's before/after source into one line for the save strip: the changed tokens
// with a little context, folded onto one line, cut only at token boundaries, sized to the room there is.

export interface Seg {
  /** ctx: unchanged text. chg: a changed token run (`old` is what it replaced). del: removed text. gap: skipped text. */
  t: 'ctx' | 'chg' | 'del' | 'gap'
  text: string
  old?: string
}

export interface StripLine {
  /** Source line of the first change. */
  line: number
  /** Context before the first change, starting on a clean token boundary. */
  pre: string
  segs: Seg[]
}

const TOK = /\s+|\d*\.\d+(?:e[-+]?\d+)?|\d+(?:e[-+]?\d+)?|#[0-9a-fA-F]{3,8}\b|[A-Za-z_$][\w$]*|[^\s]/g
const NUM = /^(?:\d*\.\d+|\d+)(?:e[-+]?\d+)?$/
/** Separators stay plain text in the strip: only values go under the underline. */
const SEP = /^(?:\s+|[,[\](){}'"`:;=])$/
const isSep = (t: string) => SEP.test(t)

function tokens(s: string) {
  const raw = s.match(TOK) ?? []
  // A minus that starts a value is part of the number: "-16" is one token, "a - 1" is not.
  const out: string[] = []
  for (let i = 0; i < raw.length; i++) {
    const t = raw[i]
    if (t === '-' && NUM.test(raw[i + 1] ?? '')) {
      let j = out.length - 1
      while (j >= 0 && /^\s/.test(out[j])) j--
      if (j < 0 || /^[,[({:=]$/.test(out[j])) {
        out.push('-' + raw[++i])
        continue
      }
    }
    out.push(t)
  }
  return out
}

/** Split a token run into alternating value runs and separator runs. */
function runs(ts: string[]): { sep: boolean; text: string }[] {
  const out: { sep: boolean; text: string }[] = []
  for (const t of ts) {
    const sep = isSep(t)
    const last = out[out.length - 1]
    if (last && last.sep === sep) last.text += t
    else out.push({ sep, text: t })
  }
  return out
}
const key = (t: string) => (/^\s/.test(t) ? ' ' : t)

type Op = { k: '=' | '-' | '+'; t: string }

function diffTokens(a: string[], b: string[]): Op[] {
  const n = a.length, m = b.length
  // Trim the common head and tail first: saves are small edits inside long calls.
  let s = 0
  while (s < n && s < m && key(a[s]) === key(b[s])) s++
  let e = 0
  while (e < n - s && e < m - s && key(a[n - 1 - e]) === key(b[m - 1 - e])) e++
  const A = a.slice(s, n - e), B = b.slice(s, m - e)
  const head: Op[] = b.slice(0, s).map((t) => ({ k: '=', t }))
  const tail: Op[] = b.slice(m - e).map((t) => ({ k: '=', t }))
  const mid: Op[] = []
  if (A.length * B.length > 250_000) {
    A.forEach((t) => mid.push({ k: '-', t }))
    B.forEach((t) => mid.push({ k: '+', t }))
  } else {
    const N = A.length, M = B.length
    const dp: Uint16Array[] = Array.from({ length: N + 1 }, () => new Uint16Array(M + 1))
    for (let i = N - 1; i >= 0; i--) for (let j = M - 1; j >= 0; j--) dp[i][j] = key(A[i]) === key(B[j]) ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    let i = 0, j = 0
    while (i < N || j < M) {
      if (i < N && j < M && key(A[i]) === key(B[j])) {
        mid.push({ k: '=', t: B[j] })
        i++, j++
      } else if (i < N && (j >= M || dp[i + 1][j] >= dp[i][j + 1])) mid.push({ k: '-', t: A[i++] })
      else mid.push({ k: '+', t: B[j++] })
    }
  }
  return [...head, ...mid, ...tail]
}

const squash = (s: string) => s.replace(/\s+/g, ' ')
const OPEN = /^[[(]$/
const CLOSE = /^[\])]$/
const QUOTE = /^['"`]$/
const ws = (t: string) => /^\s/.test(t)

/**
 * Display text for each after-side token once the call is folded onto one line:
 * newlines inside brackets vanish (`[ [` reads `[[`), a trailing comma before a closer goes (`, ]` reads `]`),
 * and any other run of whitespace is one space.
 */
function fold(ts: string[]): string[] {
  const out = ts.slice()
  const next = (i: number) => {
    for (let j = i + 1; j < ts.length; j++) if (ts[j] && !ws(ts[j])) return j
    return -1
  }
  const prev = (i: number) => {
    for (let j = i - 1; j >= 0; j--) if (ts[j] && !ws(ts[j])) return j
    return -1
  }
  const nlBetween = (a: number, b: number) => ts.slice(a + 1, b).some((t) => t.includes('\n'))
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i]
    if (t === ',') {
      const n = next(i)
      if (n >= 0 && /^[\])}]$/.test(ts[n]) && nlBetween(i, n)) out[i] = ''
    } else if (ws(t)) {
      const a = prev(i), b = next(i)
      if (a < 0 || b < 0) out[i] = ''
      else if (t.includes('\n') && (OPEN.test(ts[a]) || CLOSE.test(ts[b]))) out[i] = ''
      else out[i] = ' '
    }
  }
  // a space left between two removed pieces collapses with its neighbour
  for (let i = 1; i < out.length; i++) if (out[i] === ' ' && out[i - 1] === ' ') out[i] = ''
  return out
}

type Item = { t: 'ctx' | 'chg' | 'del'; text: string; old?: string }
const isChange = (it: Item) => it.t !== 'ctx'
const lenOf = (items: Item[]) => items.reduce((n, it) => n + it.text.length, 0)

/** A token a peek may start on: a word, a number, an opening quote, or a bracket that does not follow a word
 * or another bracket; never a comma, a closer or the tail of a.dotted.name. */
function startsCleanly(items: Item[], i: number, closingQuote: boolean) {
  const t = items[i].text
  if (!t || ws(t)) return false
  if (/^[,;:.)\]}=+*/<>|&?!%]$/.test(t)) return false
  if (QUOTE.test(t)) return !closingQuote
  const before = items[i - 1]?.text ?? ''
  if (before === '.') return false
  if (/^[[({]$/.test(t) && /[\w$[({]$/.test(before)) return false
  return true
}

/** The first tokens of a plain run, at most n characters, ending on a token (never whitespace). */
function head(items: Item[], n: number): Item[] {
  const out: Item[] = []
  let used = 0
  for (const it of items) {
    if (used + it.text.length > n) break
    out.push(it)
    used += it.text.length
  }
  // never end on a key without its value
  const trim = () => {
    while (out.length && ws(out[out.length - 1].text)) out.pop()
  }
  trim()
  if (out.length && /^[:=]$/.test(out[out.length - 1].text)) {
    out.pop()
    trim()
    if (out.length && /^[\w$]/.test(out[out.length - 1].text)) out.pop()
    trim()
  }
  return out
}

/** The last tokens of a plain run, about n characters, starting cleanly. It reaches back to at least one clean start
 * (a key or a call name) when that is at most WORD characters, so a value never loses its name. */
const WORD = 16
function tail(items: Item[], n: number, quotes?: boolean[]): Item[] {
  let best = items.length
  let used = 0
  for (let i = items.length - 1; i >= 0; i--) {
    used += items[i].text.length
    const clean = startsCleanly(items, i, quotes?.[i] ?? false)
    if (used > n && (best < items.length || used > WORD)) break
    if (clean) best = i
  }
  return items.slice(best)
}

interface Budget { pre: number; mid: number; trail: number }
const LEVELS: Budget[] = [
  { pre: 28, mid: 32, trail: 16 },
  { pre: 24, mid: 12, trail: 12 },
  { pre: 16, mid: 8, trail: 8 },
  { pre: 12, mid: 6, trail: 4 },
  { pre: 8, mid: 4, trail: 0 },
]

/** Lay the items out with a context budget, keeping changes up to index `upto` (inclusive) of the change list. */
function layout(items: Item[], C: number[], b: Budget, upto = C.length - 1) {
  const first = C[0], last = C[upto]
  // quote parity before the first change, so a peek can start on an opening quote but not a closing one
  const lead = items.slice(0, first)
  const closing: boolean[] = []
  const open: Record<string, boolean> = {}
  for (const it of lead) {
    const q = QUOTE.test(it.text)
    closing.push(q && !!open[it.text])
    if (q) open[it.text] = !open[it.text]
  }
  const pre = tail(lead, b.pre, closing)
  const segs: Seg[] = []
  const push = (it: Item | Seg) => segs.push(it.t === 'ctx' ? { t: 'ctx', text: it.text } : (it as Seg))
  for (let k = 0; k <= upto; k++) {
    push(items[C[k]])
    if (k === upto) break
    const run = items.slice(C[k] + 1, C[k + 1])
    const h = head(run, b.mid), t = tail(run, b.mid)
    // cut only when it saves something worth the ellipsis
    if (lenOf(run) <= lenOf(h) + lenOf(t) + 3 + 4) run.forEach(push)
    else {
      h.forEach(push)
      segs.push({ t: 'gap', text: ' … ' })
      t.forEach(push)
    }
  }
  const rest = items.slice(last + 1)
  const more = upto < C.length - 1
  if (more || lenOf(rest) > b.trail + 4) {
    const h = head(rest, more ? Math.min(b.mid, 4) : b.trail)
    // an ellipsis reads after a comma or a closer, never after a bracket it cannot close
    while (h.length && /^(?:[[({]|\s+)$/.test(h[h.length - 1].text)) h.pop()
    h.forEach(push)
    const end = h.length ? h[h.length - 1].text : ''
    segs.push({ t: 'gap', text: !h.length || end === ',' ? ' …' : '…' })
  } else rest.forEach(push)
  const preText = pre.map((it) => it.text).join('')
  return { pre: preText, segs, len: preText.length + segs.reduce((n, s) => n + s.text.length, 0) }
}

/** One strip line for a saved call, or null when nothing changed. `max` is the room in characters. */
export function stripLine(before: string, after: string, line: number, max = 96): StripLine | null {
  if (before === after) return null
  const ops = diffTokens(tokens(before), tokens(after))
  let firstLine = -1, nl = 0
  for (const o of ops) {
    if (o.k !== '=') {
      firstLine = nl
      break
    }
    nl += (o.t.match(/\n/g) ?? []).length
  }
  if (firstLine < 0) return null
  // after-side tokens, each tagged with the change group it belongs to (-1 for unchanged)
  const F: { t: string; g: number }[] = []
  const olds: string[][] = []
  for (let i = 0; i < ops.length; ) {
    if (ops[i].k === '=') {
      F.push({ t: ops[i++].t, g: -1 })
      continue
    }
    const g = olds.length
    const oldT: string[] = []
    let any = false
    while (i < ops.length && ops[i].k !== '=') {
      const o = ops[i++]
      if (o.k === '-') oldT.push(o.t)
      else F.push({ t: o.t, g }), (any = true)
    }
    if (!any) F.push({ t: '', g })
    olds.push(oldT)
  }
  const shown = fold(F.map((f) => f.t))
  const items: Item[] = []
  for (let i = 0; i < F.length; ) {
    const g = F[i].g
    if (g < 0) {
      if (shown[i]) items.push({ t: 'ctx', text: shown[i] })
      i++
      continue
    }
    const nowT: string[] = []
    while (i < F.length && F[i].g === g) {
      if (shown[i]) nowT.push(shown[i])
      i++
    }
    // Only the values roll and get underlined; commas, spaces and brackets around them stay plain.
    const now = runs(nowT)
    const was = runs(olds[g]).filter((r) => !r.sep).map((r) => squash(r.text).trim())
    const vals = now.filter((r) => !r.sep).length
    let k = 0
    for (const r of now) {
      if (r.sep) for (const t of r.text.match(TOK) ?? []) items.push({ t: 'ctx', text: t })
      else {
        k++
        // the last value takes any old values left over, so nothing removed goes unseen
        const old = k === vals ? was.slice(k - 1).join(' ') : was[k - 1] ?? ''
        items.push({ t: 'chg', text: r.text, old })
      }
    }
    if (!vals && was.length) items.push({ t: 'del', text: was.join(' ') })
  }
  // the comma or semicolon that ends the statement is not part of the call
  while (items.length && items[items.length - 1].t === 'ctx' && /^(?:[,;]|\s+)$/.test(items[items.length - 1].text)) items.pop()
  const C = items.map((it, i) => (isChange(it) ? i : -1)).filter((i) => i >= 0)
  if (!C.length) return null
  // Widest context that fits with every change; failing that, as many changes as fit.
  let out = LEVELS.map((b) => layout(items, C, b)).find((l) => l.len <= max)
  for (let upto = C.length - 2; upto >= 0 && !out; upto--) out = LEVELS.slice(1).map((b) => layout(items, C, b, upto)).find((l) => l.len <= max)
  // nothing fits: the first change with the least context (the strip clips the rest)
  out ??= layout(items, C, LEVELS[LEVELS.length - 1], 0)
  // neighbouring plain runs read as one
  const merged: Seg[] = []
  for (const sg of out.segs) {
    const prev = merged[merged.length - 1]
    if (prev && prev.t === 'ctx' && sg.t === 'ctx') merged[merged.length - 1] = { t: 'ctx', text: prev.text + sg.text }
    else merged.push(sg)
  }
  return { line: line + firstLine, pre: out.pre, segs: merged }
}

/** Pair the characters of an old and a new token for the digit roll. Numbers align on the decimal point. */
export function pairChars(old: string, now: string): [string, string][] {
  const num = /^-?\d*\.?\d+$/
  if (num.test(old) && num.test(now)) {
    // the sign is its own column, so "-16" to "-8" rolls digits, not the minus
    const an = old.startsWith('-'), bn = now.startsWith('-')
    if (an || bn) {
      const rest = pairChars(an ? old.slice(1) : old, bn ? now.slice(1) : now)
      return [[an ? '-' : '', bn ? '-' : ''], ...rest]
    }
    const [ai, af = ''] = old.split('.')
    const [bi, bf = ''] = now.split('.')
    const wi = Math.max(ai.length, bi.length), wf = Math.max(af.length, bf.length)
    const a = ai.padStart(wi, '\0') + (old.includes('.') ? '.' : now.includes('.') ? '\0' : '') + af.padEnd(wf, '\0')
    const b = bi.padStart(wi, '\0') + (now.includes('.') ? '.' : old.includes('.') ? '\0' : '') + bf.padEnd(wf, '\0')
    return [...b].map((c, i) => [a[i] === '\0' ? '' : a[i], c === '\0' ? '' : c])
  }
  const w = Math.max(old.length, now.length)
  return Array.from({ length: w }, (_, i) => [old[i] ?? '', now[i] ?? ''])
}

/** A save error as one calm line: never raw JSON or a stack. */
export function calmError(err?: string): string {
  if (!err) return 'Could not save'
  let s = String(err).split('\n')[0].trim()
  if (/^[[{<]/.test(s) || /JSON|Unexpected (token|end)|is not valid/i.test(s)) return 'The save server sent an unreadable reply'
  if (/Failed to fetch|NetworkError|ECONNREFUSED|Load failed|fetch failed/i.test(s)) return 'The save server is not reachable'
  s = s.replace(/^(Error|TypeError|SyntaxError|RangeError):\s*/, '')
  if (s.length > 140) s = s.slice(0, 137).trimEnd() + '…'
  return s || 'Could not save'
}
