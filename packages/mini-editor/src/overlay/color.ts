// Colour maths in Oklab/OKLCH. Parse what the source wrote, format back in the same notation.

export interface Oklch { l: number; c: number; h: number; a: number }
export type Format = 'hex' | 'rgb' | 'oklch' | 'hsl'

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const toLin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const toGam = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)

export function rgbToOklab(r: number, g: number, b: number): [number, number, number] {
  r = toLin(r); g = toLin(g); b = toLin(b)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}

/** Returns linear-free sRGB in 0..1, possibly out of gamut. */
export function oklabToRgb(L: number, A: number, B: number): [number, number, number] {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3
  return [
    toGam(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    toGam(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    toGam(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ]
}

export function oklchToRgb(c: Oklch): [number, number, number] {
  const hr = (c.h * Math.PI) / 180
  return oklabToRgb(c.l, c.c * Math.cos(hr), c.c * Math.sin(hr))
}

export function rgbToOklch(r: number, g: number, b: number, a = 1): Oklch {
  const [L, A, B] = rgbToOklab(r, g, b)
  const c = Math.hypot(A, B)
  let h = (Math.atan2(B, A) * 180) / Math.PI
  if (h < 0) h += 360
  return { l: L, c, h: c < 1e-4 ? 0 : h, a }
}

export const inGamut = (rgb: number[]) => rgb.every((v) => v >= -0.0005 && v <= 1.0005)

export function parseColor(s: string): { c: Oklch; format: Format } | null {
  s = s.trim()
  let m = /^#([0-9a-f]{3,8})$/i.exec(s)
  if (m) {
    let h = m[1]
    if (h.length <= 4) h = h.split('').map((x) => x + x).join('')
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255
    return { c: rgbToOklch(n(0), n(2), n(4), h.length === 8 ? n(6) : 1), format: 'hex' }
  }
  m = /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)(?:deg)?\s*(?:\/\s*([\d.]+)(%?))?\s*\)$/i.exec(s)
  if (m) {
    const l = parseFloat(m[1]) / (m[2] ? 100 : 1)
    const a = m[5] ? parseFloat(m[5]) / (m[6] ? 100 : 1) : 1
    return { c: { l, c: parseFloat(m[3]), h: parseFloat(m[4]), a }, format: 'oklch' }
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+)(%?))?\s*\)$/i.exec(s)
  if (m) {
    const a = m[4] ? parseFloat(m[4]) / (m[5] ? 100 : 1) : 1
    return { c: rgbToOklch(+m[1] / 255, +m[2] / 255, +m[3] / 255, a), format: 'rgb' }
  }
  m = /^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%(?:[\s,/]+([\d.]+)(%?))?\s*\)$/i.exec(s)
  if (m) {
    const [r, g, b] = hslToRgb(+m[1], +m[2] / 100, +m[3] / 100)
    const a = m[4] ? parseFloat(m[4]) / (m[5] ? 100 : 1) : 1
    return { c: rgbToOklch(r, g, b, a), format: 'hsl' }
  }
  return null
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return [f(0), f(8), f(4)]
}

const r3 = (v: number, d = 3) => String(Number(v.toFixed(d)))

/** Reduce chroma until the colour fits sRGB (keeps L and h). */
export function toGamut(c: Oklch): Oklch {
  if (inGamut(oklchToRgb(c))) return c
  let lo = 0, hi = c.c
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2
    if (inGamut(oklchToRgb({ ...c, c: mid }))) lo = mid
    else hi = mid
  }
  return { ...c, c: lo }
}

export function formatColor(c: Oklch, format: Format): string {
  if (format === 'oklch') return `oklch(${r3(c.l)} ${r3(c.c)} ${r3(c.h, 1)}${c.a < 1 ? ` / ${r3(c.a, 2)}` : ''})`
  const [r, g, b] = oklchToRgb(toGamut(c)).map((v) => Math.round(clamp(v) * 255))
  if (format === 'rgb') return c.a < 1 ? `rgb(${r} ${g} ${b} / ${r3(c.a, 2)})` : `rgb(${r} ${g} ${b})`
  if (format === 'hsl') {
    const [h, s, l] = rgbToHsl(r / 255, g / 255, b / 255)
    return `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%)`
  }
  const hex = (n: number) => n.toString(16).padStart(2, '0')
  return `#${hex(r)}${hex(g)}${hex(b)}${c.a < 1 ? hex(Math.round(c.a * 255)) : ''}`
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b), min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, s, l]
}

export function cssOf(c: Oklch) {
  return formatColor(c, 'oklch')
}

// Gradients: linear-gradient([in oklab] [angle], stop [pos], ...)
export interface Gradient {
  type: string
  interp: string // e.g. "in oklab", may be empty
  angle: string // e.g. "90deg", may be empty
  stops: { color: string; pos: number }[]
}

function splitTop(s: string) {
  const out: string[] = []
  let depth = 0, cur = ''
  for (const ch of s) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      out.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

export function parseGradient(s: string): Gradient | null {
  const m = /^((?:repeating-)?(?:linear|radial|conic)-gradient)\((.*)\)$/is.exec(s.trim())
  if (!m) return null
  const parts = splitTop(m[2])
  let interp = '', angle = ''
  const first = parts[0]
  if (first && !parseColor(first.replace(/\s+[\d.]+%$/, ''))) {
    parts.shift()
    const im = /\bin\s+[a-z-]+(\s+(shorter|longer|increasing|decreasing)\s+hue)?/i.exec(first)
    if (im) interp = im[0]
    angle = first.replace(im?.[0] ?? '', '').trim()
  }
  const stops = parts.map((p, i) => {
    const pm = /^(.*?)(?:\s+(-?[\d.]+)%)?$/.exec(p)!
    return { color: pm[1].trim(), pos: pm[2] !== undefined ? parseFloat(pm[2]) / 100 : i / Math.max(1, parts.length - 1) }
  })
  return { type: m[1], interp, angle, stops }
}

export function formatGradient(g: Gradient): string {
  const head = [g.interp, g.angle].filter(Boolean).join(' ')
  const stops = g.stops.map((s) => `${s.color} ${r3(s.pos * 100, 1)}%`)
  return `${g.type}(${[head, ...stops].filter(Boolean).join(', ')})`
}
