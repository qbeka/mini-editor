// Kind inference and value plumbing. Shared by the dev runtime, the overlay and the save server.
import { KIND, bezier, box, camera, path, spring, transform, uniforms } from './values'
import { isShadowString } from './shadow'

export type Kind =
  | 'number' | 'boolean' | 'string' | 'color' | 'gradient' | 'shadow' | 'vec2' | 'vec3'
  | 'path' | 'spring' | 'bezier' | 'box' | 'transform' | 'camera' | 'uniforms' | 'json'

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isVec = (v: unknown, n?: number) => Array.isArray(v) && v.length >= 2 && v.length <= 3 && v.every(isNum) && (!n || v.length === n)

const COLOR_RE = /^(#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|color)\(.+\))$/i
export const isColorString = (s: string) => COLOR_RE.test(s.trim())
export const isGradientString = (s: string) => /^(repeating-)?(linear|radial|conic)-gradient\(/i.test(s.trim())

export function kindOf(v: unknown): Kind {
  if (v && typeof v === 'object' && (v as any)[KIND]) return (v as any)[KIND]
  if (isNum(v)) return 'number'
  if (typeof v === 'boolean') return 'boolean'
  if (typeof v === 'string') return isGradientString(v) ? 'gradient' : isColorString(v) ? 'color' : isShadowString(v) ? 'shadow' : 'string'
  if (isVec(v, 2)) return 'vec2'
  if (isVec(v, 3)) return 'vec3'
  if (Array.isArray(v) && v.length >= 2 && v.every((p) => isVec(p))) return 'path'
  return 'json'
}

export function plain<T>(v: T): T {
  return v === undefined ? v : JSON.parse(JSON.stringify(v))
}

/** Rebuild a tagged value of `kind` from plain JSON. */
export function make(kind: Kind, raw: any, prev?: any): any {
  switch (kind) {
    case 'spring': return spring(raw)
    case 'bezier': return bezier(raw[0], raw[1], raw[2], raw[3])
    case 'path': return path(plain(raw), { closed: prev?.closed })
    case 'box': return box(plain(raw))
    case 'transform': return transform(plain(raw))
    case 'camera': return camera(plain(raw))
    case 'uniforms': {
      const flat: Record<string, any> = {}
      for (const k in raw) flat[k] = plain(raw[k]?.value ?? raw[k])
      return uniforms(flat)
    }
    default: return plain(raw)
  }
}

/** Mutate `target` to equal `src` (arrays and objects in place). Returns the target or the new primitive. */
export function assignDeep(target: any, src: any): any {
  if (Array.isArray(target) && Array.isArray(src)) {
    target.length = src.length
    for (let i = 0; i < src.length; i++) {
      const t = target[i], s = src[i]
      target[i] = t && typeof t === 'object' && s && typeof s === 'object' ? assignDeep(t, s) : plain(s)
    }
    return target
  }
  if (target && typeof target === 'object' && src && typeof src === 'object') {
    for (const k of Object.keys(src)) {
      const t = target[k], s = src[k]
      target[k] = t && typeof t === 'object' && s && typeof s === 'object' ? assignDeep(t, s) : plain(s)
    }
    return target
  }
  return src
}

export function equal(a: any, b: any): boolean {
  if (a === b) return true
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-9
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const ka = Object.keys(a), kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  for (const k of ka) if (!equal(a[k], b[k])) return false
  return true
}

/**
 * The helper call arguments for a value, used when writing back to source.
 * Keys equal to their helper default are left out so we never add noise to a call.
 */
export function toArgs(kind: Kind, v: any): any[] | null {
  switch (kind) {
    case 'spring': {
      const o: any = { stiffness: v.stiffness, damping: v.damping }
      if (v.mass !== 1) o.mass = v.mass
      return [o]
    }
    case 'bezier': return [v[0], v[1], v[2], v[3]]
    case 'path': return [plain([...v])]
    case 'box': case 'transform': case 'camera': return [plain(v)]
    case 'uniforms': {
      const o: any = {}
      for (const k in v) o[k] = plain(v[k]?.value ?? v[k])
      return [o]
    }
    default: return null
  }
}

export const HELPERS = ['spring', 'bezier', 'path', 'box', 'transform', 'camera', 'uniforms'] as const
