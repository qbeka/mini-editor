// CSS box-shadow strings as layers, and back. Shared by kind inference, the save server and the editor.

export interface ShadowLayer {
  inset: boolean
  x: number
  y: number
  blur: number
  spread: number
  color: string
}

/** Split on commas outside parentheses: rgba(0, 0, 0, .2) stays one piece. */
export function splitLayers(s: string): string[] {
  const out: string[] = []
  let depth = 0, cur = ''
  for (const ch of s) {
    if (ch === '(') depth++
    else if (ch === ')') depth--
    if (ch === ',' && !depth) (out.push(cur.trim()), (cur = ''))
    else cur += ch
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

// a length is 0 or a px number: CSS rejects other unitless numbers, and em/rem would not survive a drag
const LEN = /^(-?(?:\d+\.?\d*|\.\d+))(px)?$/
const COLOR = /^(#[0-9a-f]{3,8}|(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\(.+\)|[a-z]+)$/i

function words(s: string): string[] {
  const out: string[] = []
  let depth = 0, cur = ''
  for (const ch of s.trim()) {
    if (ch === '(') depth++
    else if (ch === ')') depth--
    if (/\s/.test(ch) && !depth) {
      if (cur) out.push(cur)
      cur = ''
    } else cur += ch
  }
  if (cur) out.push(cur)
  return out
}

function parseLayer(s: string): ShadowLayer | null {
  let inset = false, color = '', ended = false
  const lens: number[] = []
  for (const w of words(s)) {
    const m = LEN.exec(w)
    if (m) {
      if (ended) return null // the lengths come together, before or after the colour
      if (Number(m[1]) !== 0 && !m[2]) return null
      lens.push(Number(m[1]))
      continue
    }
    if (lens.length) ended = true
    if (w.toLowerCase() === 'inset' && !inset) inset = true
    else if (!color && COLOR.test(w) && w.toLowerCase() !== 'none') color = w
    else return null
  }
  if (lens.length < 2 || lens.length > 4) return null
  const [x, y, blur = 0, spread = 0] = lens
  if (blur < 0) return null
  return { inset, x, y, blur, spread, color: color || 'currentcolor' }
}

/** The layers of a box-shadow string, or null when it is not one. */
export function parseShadow(s: string): ShadowLayer[] | null {
  if (typeof s !== 'string' || s.length > 2000) return null
  const parts = splitLayers(s)
  if (!parts.length || parts.length > 12) return null
  const out: ShadowLayer[] = []
  for (const p of parts) {
    const l = parseLayer(p)
    if (!l) return null
    out.push(l)
  }
  return out
}

export const isShadowString = (s: string) => parseShadow(s) !== null

const px = (n: number) => (n === 0 ? '0' : `${Number(n.toFixed(2))}px`)

export function formatShadow(layers: ShadowLayer[]): string {
  return layers
    .map((l) => {
      const lens = [l.x, l.y, l.blur, l.spread]
      if (l.spread === 0) lens.pop()
      return `${l.inset ? 'inset ' : ''}${lens.map(px).join(' ')} ${l.color}`
    })
    .join(', ')
}
