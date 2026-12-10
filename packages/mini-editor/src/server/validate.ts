// Shape checks for a save. A value has to look like the literal it replaces (same kind, finite numbers,
// the same keys and lengths) before anything is written. Messages are one line, for the overlay toast.
import { isColorString, isGradientString, kindOf, type Kind } from '../kinds'
import { isShadowString } from '../shadow'
import * as values from '../values'
import { evaluate, unwrap, UNKNOWN, type Node } from './ast'
import { findCall, RewriteError } from './rewrite'

const KINDS = new Set<Kind>(['number', 'boolean', 'string', 'color', 'gradient', 'shadow', 'vec2', 'vec3', 'path', 'spring', 'bezier', 'box', 'transform', 'camera', 'uniforms', 'json'])
const HELPER_FNS: Record<string, (...a: any[]) => any> = {
  spring: values.spring, bezier: values.bezier, path: values.path, box: values.box, transform: values.transform, camera: values.camera, uniforms: values.uniforms,
}
const TEXT = new Set<Kind>(['string', 'color', 'gradient', 'shadow'])
const BOX_KEYS = ['width', 'height', 'padding', 'borderRadius', 'gap', 'margin', 'minWidth', 'minHeight', 'maxWidth', 'maxHeight', 'top', 'left', 'right', 'bottom', 'inset']
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
// Colour and gradient text: CSS functions, numbers, units and names. No quotes, braces, semicolons or angle brackets.
const CSS_TEXT = /^[#\w\s(),.%/+*-]+$/
const SHORT_CSS = /^[#\w\s(),.%/+*-]{0,100}$/

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const nums = (v: unknown, lengths?: number[]): v is number[] => Array.isArray(v) && v.every(num) && (!lengths || lengths.includes(v.length))
const obj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v)
const safeText = (s: string, max: number) => s.length <= max && !/<\/script|<!--/i.test(s)

/** The literal at the call site: its kind (when it can be told) and its value (UNKNOWN when not foldable). */
export function literalOf(value: Node | undefined, helperNames: Map<string, string>): { kind?: Kind; value: any } {
  if (!value) return { value: UNKNOWN }
  const v = unwrap(value)
  const helper = v.type === 'CallExpression' && v.callee.type === 'Identifier' ? helperNames.get(v.callee.name) : undefined
  if (helper) {
    const args = v.arguments.map(evaluate)
    if (args.some((a: any) => a === UNKNOWN)) return { kind: helper as Kind, value: UNKNOWN }
    return { kind: helper as Kind, value: JSON.parse(JSON.stringify(HELPER_FNS[helper](...args))) }
  }
  const cur = evaluate(v)
  return cur === UNKNOWN ? { value: UNKNOWN } : { kind: kindOf(cur), value: cur }
}

const fail = (msg: string): never => {
  throw new RewriteError(msg, 400)
}

function plainJson(v: any, depth = 0): boolean {
  if (depth > 8) return false
  if (v === null || typeof v === 'boolean') return true
  if (typeof v === 'number') return Number.isFinite(v)
  if (typeof v === 'string') return safeText(v, 10000)
  if (Array.isArray(v)) return v.length <= 2000 && v.every((x) => plainJson(x, depth + 1))
  if (obj(v)) {
    const keys = Object.keys(v)
    return keys.length <= 500 && keys.every((k) => !BAD_KEYS.has(k) && k.length <= 200 && plainJson(v[k], depth + 1))
  }
  return false
}

const unwrapUniform = (x: any) => (obj(x) && 'value' in x ? x.value : x)

/** Throws a RewriteError (400) unless `value` is a well formed `kind` shaped like `cur` (the literal in the file). */
export function checkValue(id: string, kind: Kind, value: any, cur: any = UNKNOWN): void {
  const known = cur !== UNKNOWN && cur !== undefined
  const q = `"${id}"`
  switch (kind) {
    case 'number':
      if (!num(value)) fail(`${q} needs a finite number.`)
      return
    case 'boolean':
      if (typeof value !== 'boolean') fail(`${q} needs true or false.`)
      return
    case 'string':
      if (typeof value !== 'string' || !safeText(value, 10000)) fail(`${q} needs plain text without </script> or <!--.`)
      return
    case 'color':
      if (typeof value !== 'string' || value.length > 200 || !CSS_TEXT.test(value) || !isColorString(value)) fail(`${q} needs a colour like #f4f1ea or oklch(0.7 0.1 30).`)
      return
    case 'gradient':
      if (typeof value !== 'string' || value.length > 4000 || !CSS_TEXT.test(value) || !isGradientString(value)) fail(`${q} needs a CSS gradient like linear-gradient(90deg, #fff, #000).`)
      return
    case 'shadow':
      if (typeof value !== 'string' || value.length > 2000 || !CSS_TEXT.test(value) || !isShadowString(value)) fail(`${q} needs a box-shadow like 0 8px 24px rgba(0, 0, 0, 0.12).`)
      return
    case 'vec2':
    case 'vec3': {
      const n = kind === 'vec2' ? 2 : 3
      if (!nums(value, [n]) || (known && Array.isArray(cur) && cur.length !== n)) fail(`${q} needs ${n} finite numbers.`)
      return
    }
    case 'bezier':
      if (!nums(value, [4])) fail(`${q} needs a bezier of exactly 4 finite numbers.`)
      return
    case 'spring': {
      const ok = obj(value) && ['stiffness', 'damping', 'mass'].every((k) => num(value[k]) && value[k] >= 0)
        && Object.keys(value).every((k) => k === 'type' || k === 'stiffness' || k === 'damping' || k === 'mass')
        && (value.type === undefined || value.type === 'spring')
      if (!ok) fail(`${q} needs a spring with finite stiffness, damping and mass.`)
      return
    }
    case 'path': {
      const pts = value
      if (!Array.isArray(pts) || pts.length < 1 || pts.length > 2000) fail(`${q} needs a path of 1 to 2000 points.`)
      const dim = (p: number[]) => (p.length <= 3 ? p.length : p.length / 2)
      if (!pts.every((p: unknown) => nums(p, [2, 3, 4, 6]))) fail(`${q} needs points of 2, 3, 4 or 6 finite numbers.`)
      const d = dim(pts[0])
      const want = known && Array.isArray(cur) && Array.isArray(cur[0]) ? dim(cur[0]) : d
      if (!pts.every((p: number[]) => dim(p) === want)) fail(`${q} needs every point in ${want}D, like the path in the file.`)
      return
    }
    case 'box': {
      if (!obj(value)) fail(`${q} needs a box of numbers.`)
      const allowed = new Set([...BOX_KEYS, ...(known && obj(cur) ? Object.keys(cur) : [])])
      for (const k of Object.keys(value)) {
        const x = value[k]
        if (BAD_KEYS.has(k) || !allowed.has(k)) fail(`${q} has a key the box does not know: ${k.slice(0, 40)}.`)
        if (!(num(x) || (nums(x) && x.length >= 1 && x.length <= 4) || (typeof x === 'string' && SHORT_CSS.test(x)))) fail(`${q} needs finite numbers for ${k}.`)
      }
      return
    }
    case 'transform': {
      const keys = ['position', 'rotation', 'scale']
      if (!obj(value) || !keys.every((k) => nums(value[k], [3])) || Object.keys(value).some((k) => !keys.includes(k))) fail(`${q} needs position, rotation and scale as 3 finite numbers each.`)
      return
    }
    case 'camera': {
      const keys = ['position', 'target', 'fov']
      const ok = obj(value) && nums(value.position, [3]) && nums(value.target, [3]) && num(value.fov) && value.fov > 0 && value.fov < 180 && Object.keys(value).every((k) => keys.includes(k))
      if (!ok) fail(`${q} needs a camera with position, target and a fov between 0 and 180.`)
      return
    }
    case 'uniforms': {
      if (!obj(value)) fail(`${q} needs uniforms of numbers.`)
      for (const k of Object.keys(value)) {
        const x = unwrapUniform(value[k])
        if (BAD_KEYS.has(k) || !(num(x) || (nums(x) && x.length >= 1 && x.length <= 16))) fail(`${q} needs a finite number or a list of numbers for ${k.slice(0, 40)}.`)
        if (known && obj(cur)) {
          if (!(k in cur)) fail(`${q} has no uniform named ${k.slice(0, 40)} in the file.`)
          const c = unwrapUniform(cur[k])
          if (Array.isArray(c) !== Array.isArray(x) || (Array.isArray(c) && c.length !== x.length)) fail(`${q} needs ${k} shaped like the file.`)
        }
      }
      return
    }
    case 'json': {
      if (!plainJson(value)) fail(`${q} holds a value that cannot be written to source.`)
      if (known && (Array.isArray(cur) !== Array.isArray(value) || typeof cur !== typeof value)) fail(`${q} needs a value shaped like the one in the file.`)
      return
    }
  }
  fail(`${q} has a value type mini-editor does not know.`)
}

/** Check a save request against the file before rewriting it. Returns the `saved` value to use (dropped when malformed). */
export function checkSave(code: string, file: string, body: { id: string; kind: Kind; value: any; saved?: any }): any {
  if (!KINDS.has(body.kind)) fail(`"${body.id}" has a value type mini-editor does not know.`)
  const found = findCall(code, file, body.id)
  if (!found) throw new RewriteError(`No tune("${body.id}") in this file.`, 404)
  const lit = literalOf(found.call.value, found.helperNames)
  if (lit.kind && lit.kind !== body.kind && !(TEXT.has(lit.kind) && TEXT.has(body.kind))) fail(`"${body.id}" is a ${lit.kind} in source, not a ${body.kind}.`)
  checkValue(body.id, body.kind, body.value, lit.value)
  if (body.saved === undefined) return undefined
  try {
    checkValue(body.id, body.kind, body.saved, lit.value)
    return body.saved
  } catch {
    return undefined
  }
}
