// Token-precise write-back. Walk the existing literal next to the new value and replace only the
// tokens that changed. Structure changes (added points) reprint just that subtree in the file's style.
import { equal, toArgs, type Kind } from '../kinds'
import { blocksOf, evaluate, parseBlock, scan, unwrap, walk, UNKNOWN, type Block, type Node, type TuneCall } from './ast'

interface Edit { start: number; end: number; text: string }

interface Style {
  quote: '"' | "'"
  leadingZero: boolean
}

export interface RewriteResult {
  code: string
  changed: boolean
  line: number
  before: string
  after: string
}

export class RewriteError extends Error {
  constructor(message: string, public status = 400) {
    super(message)
  }
}

export function fmtNum(n: number, leadingZero = true): string {
  let s = String(Number(n.toFixed(4)))
  if (s === '-0') s = '0'
  if (s.includes('e')) s = n.toFixed(4).replace(/\.?0+$/, '')
  if (!leadingZero) s = s.replace(/^(-?)0\./, '$1.')
  return s
}

/**
 * The file's quote style, from its JS string literals. JSX attributes are left out: className="x" says nothing
 * about how the code quotes strings. Falls back to counting raw quotes when there is no file name or it does not parse.
 */
function quoteOf(code: string, file?: string): '"' | "'" | null {
  if (!file) return null
  let single = 0, double = 0
  try {
    for (const b of blocksOf(code, file)) {
      walk(parseBlock(b.code, file).program, (n, stack) => {
        if (n.type !== 'StringLiteral' || stack[stack.length - 1]?.type === 'JSXAttribute') return
        const q = n.extra?.raw?.[0]
        if (q === "'") single++
        else if (q === '"') double++
      })
    }
  } catch {
    return null
  }
  if (!single && !double) return null
  return double > single ? '"' : "'"
}

function detectStyle(code: string, file?: string): Style {
  const single = (code.match(/'[^'\n]*'/g) || []).length
  const double = (code.match(/"[^"\n]*"/g) || []).length
  const bare = (code.match(/(?<![\w.])\.\d/g) || []).length
  const zero = (code.match(/(?<![\w.])0\.\d/g) || []).length
  return { quote: quoteOf(code, file) ?? (double > single ? '"' : "'"), leadingZero: !(bare > zero) }
}

function quoteStr(s: string, q: string) {
  const json = JSON.stringify(s).slice(1, -1)
  if (q === '"') return `"${json}"`
  return `'${json.replace(/\\"/g, '"').replace(/'/g, "\\'")}'`
}

const IDENT = /^[A-Za-z_$][\w$]*$/

function lineStartOf(code: string, pos: number) {
  return code.lastIndexOf('\n', pos - 1) + 1
}
function indentAt(code: string, pos: number) {
  const ls = lineStartOf(code, pos)
  return /^[ \t]*/.exec(code.slice(ls))![0]
}
function lineOf(code: string, pos: number) {
  let n = 1
  for (let i = 0; i < pos; i++) if (code.charCodeAt(i) === 10) n++
  return n
}

class Patcher {
  edits: Edit[] = []
  constructor(public code: string, public block: Block, public style: Style) {}

  abs(n: number) {
    return this.block.offset + n
  }

  text(n: Node) {
    return this.code.slice(this.abs(n.start), this.abs(n.end))
  }

  replace(n: Node, text: string) {
    this.edits.push({ start: this.abs(n.start), end: this.abs(n.end), text })
  }

  insert(pos: number, text: string) {
    this.edits.push({ start: pos, end: pos, text })
  }

  print(v: any, indent: string, leadingZero = this.style.leadingZero): string {
    if (typeof v === 'number') return fmtNum(v, leadingZero)
    if (typeof v === 'string') return quoteStr(v, this.style.quote)
    if (typeof v === 'boolean' || v === null) return String(v)
    if (Array.isArray(v)) return `[${v.map((x) => this.print(x, indent, leadingZero)).join(', ')}]`
    if (typeof v === 'object') {
      const parts = Object.keys(v).map((k) => `${IDENT.test(k) ? k : quoteStr(k, this.style.quote)}: ${this.print(v[k], indent, leadingZero)}`)
      return parts.length ? `{ ${parts.join(', ')} }` : '{}'
    }
    return 'undefined'
  }

  same(a: any, b: any): boolean {
    if (typeof a === 'number' && typeof b === 'number') return fmtNum(a) === fmtNum(b)
    if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => this.same(x, b[i]))
    if (a && b && typeof a === 'object' && typeof b === 'object') {
      const ka = Object.keys(a), kb = Object.keys(b)
      return ka.length === kb.length && ka.every((k) => this.same(a[k], b[k]))
    }
    return a === b
  }

  /** Patch `node` so it evaluates to `next`. `prev` is what the runtime last saw at this spot. */
  patch(node: Node, next: any, prev: any) {
    const n = unwrap(node)
    const cur = evaluate(n)
    if (cur !== UNKNOWN && this.same(cur, next)) return
    if (cur === UNKNOWN && prev !== undefined && this.same(prev, next)) return

    if (Array.isArray(next) && n.type === 'ArrayExpression') return this.patchArray(n, next, Array.isArray(prev) ? prev : cur !== UNKNOWN ? cur : undefined)
    if (next && typeof next === 'object' && !Array.isArray(next) && n.type === 'ObjectExpression') return this.patchObject(n, next, prev && typeof prev === 'object' ? prev : cur !== UNKNOWN ? cur : undefined)

    if (typeof next === 'number') {
      const raw = this.text(n)
      const lz = /^-?\./.test(raw) ? false : /^-?0\./.test(raw) ? true : this.style.leadingZero
      return this.replace(n, fmtNum(next, lz))
    }
    if (typeof next === 'string' && (n.type === 'StringLiteral' || n.type === 'TemplateLiteral')) {
      const raw = this.text(n)
      const q = raw[0] === '`' ? '`' : raw[0]
      if (q === '`') return this.replace(n, '`' + next.replace(/[`\\]|\$\{/g, (m) => '\\' + m) + '`')
      return this.replace(n, quoteStr(next, q))
    }
    this.replace(n, this.print(next, indentAt(this.code, this.abs(n.start))))
  }

  patchArray(n: Node, next: any[], prev: any[] | undefined) {
    const els: Node[] = n.elements
    const common = Math.min(els.length, next.length)
    for (let i = 0; i < common; i++) if (els[i]) this.patch(els[i], next[i], prev?.[i])
    if (next.length > els.length) {
      const extra = next.slice(els.length)
      if (els.length === 0) {
        this.insert(this.abs(n.start) + 1, extra.map((v) => this.print(v, '')).join(', '))
        return
      }
      const last = els[els.length - 1]
      const lastEnd = this.abs(last.end)
      const after = this.code.slice(lastEnd, this.abs(n.end) - 1)
      const trailing = /^\s*,/.test(after)
      const multiline = els.length > 1 ? this.lineBreakBetween(els[0], els[els.length - 1]) : this.lineBreakBetweenAbs(this.abs(n.start), this.abs(els[0].start))
      const lz = this.leadingZeroOf(last)
      const ind = indentAt(this.code, this.abs(last.start))
      const parts = extra.map((v) => this.printLike(v, last, lz))
      const sep = multiline ? `,\n${ind}` : ', '
      const text = sep + parts.join(sep)
      if (trailing) {
        const commaPos = lastEnd + after.indexOf(',')
        this.insert(commaPos, text)
      } else this.insert(lastEnd, text)
    } else if (next.length < els.length) {
      if (next.length === 0) {
        this.edits.push({ start: this.abs(n.start) + 1, end: this.abs(n.end) - 1, text: '' })
        return
      }
      this.edits.push({ start: this.abs(els[next.length - 1].end), end: this.abs(els[els.length - 1].end), text: '' })
    }
  }

  patchObject(n: Node, next: Record<string, any>, prev: Record<string, any> | undefined) {
    const seen = new Set<string>()
    for (const p of n.properties) {
      if (p.type !== 'ObjectProperty' || p.computed) continue
      const k = p.key.type === 'Identifier' ? p.key.name : String(p.key.value)
      if (!(k in next)) continue
      seen.add(k)
      if (p.shorthand) {
        if (prev && this.same(prev[k], next[k])) continue
        this.replace(p, `${k}: ${this.print(next[k], '')}`)
        continue
      }
      this.patch(p.value, next[k], prev?.[k])
    }
    const missing = Object.keys(next).filter((k) => !seen.has(k))
    if (!missing.length) return
    const props = n.properties
    const fmt = (k: string) => `${IDENT.test(k) ? k : quoteStr(k, this.style.quote)}: ${this.print(next[k], '')}`
    if (!props.length) {
      this.edits.push({ start: this.abs(n.start), end: this.abs(n.end), text: `{ ${missing.map(fmt).join(', ')} }` })
      return
    }
    const last = props[props.length - 1]
    const lastEnd = this.abs(last.end)
    const after = this.code.slice(lastEnd, this.abs(n.end) - 1)
    const trailing = /^\s*,/.test(after)
    const multiline = this.lineBreakBetweenAbs(this.abs(n.start), this.abs(props[0].start))
    const ind = indentAt(this.code, this.abs(last.start))
    const sep = multiline ? `,\n${ind}` : ', '
    const text = sep + missing.map(fmt).join(sep)
    if (trailing) this.insert(lastEnd + after.indexOf(','), text)
    else this.insert(lastEnd, text)
  }

  /** Print a new array element shaped like an existing sibling (bracket spacing, number style). */
  printLike(v: any, sibling: Node, lz: boolean) {
    const s = unwrap(sibling)
    if (Array.isArray(v) && s.type === 'ArrayExpression') {
      const raw = this.text(s)
      const spaced = /^\[\s/.test(raw)
      const sepM = s.elements.length > 1 ? this.code.slice(this.abs(s.elements[0].end), this.abs(s.elements[1].start)) : ', '
      const inner = v.map((x) => (Array.isArray(x) && s.elements[0] ? this.printLike(x, s.elements[0], lz) : this.print(x, '', lz))).join(sepM.includes('\n') ? ', ' : sepM)
      return spaced ? `[ ${inner} ]` : `[${inner}]`
    }
    return this.print(v, '', lz)
  }

  leadingZeroOf(n: Node): boolean {
    const raw = this.text(n)
    if (/(?<![\w.])\.\d/.test(raw)) return false
    if (/(?<![\w.])0\.\d/.test(raw)) return true
    return this.style.leadingZero
  }

  lineBreakBetween(a: Node, b: Node) {
    return this.lineBreakBetweenAbs(this.abs(a.start), this.abs(b.start))
  }
  lineBreakBetweenAbs(a: number, b: number) {
    return this.code.slice(a, b).includes('\n')
  }

  apply(): string {
    const sorted = [...this.edits].sort((a, b) => b.start - a.start || b.end - a.end)
    let out = this.code
    for (const e of sorted) out = out.slice(0, e.start) + e.text + out.slice(e.end)
    return out
  }
}

export interface RewriteInput {
  id: string
  kind: Kind
  value: any
  saved?: any // the value the runtime believed the source held
}

export function findCall(code: string, file: string, id: string): { call: TuneCall; helperNames: Map<string, string> } | null {
  const s = scan(code, file)
  const matches = s.calls.filter((c) => c.id === id)
  if (!matches.length) return null
  if (matches.length > 1) throw new RewriteError(`"${id}" is used ${matches.length} times in ${file}. Give each call its own id.`, 409)
  return { call: matches[0], helperNames: s.helperNames }
}

/** Rewrite the literal of tune(id, ...) in `code`. */
export function rewrite(code: string, file: string, input: RewriteInput): RewriteResult {
  const found = findCall(code, file, input.id)
  if (!found) throw new RewriteError(`No tune("${input.id}") in ${file}`, 404)
  const { call, helperNames } = found
  if (!call.value) throw new RewriteError(`tune("${input.id}") has no value`)
  const p = new Patcher(code, call.block, detectStyle(code, file))
  const v = unwrap(call.value)
  const helper = v.type === 'CallExpression' && v.callee.type === 'Identifier' ? helperNames.get(v.callee.name) : undefined
  const args = helper ? toArgs(input.kind, input.value) : null
  if (helper && args) dropDefaults(input.kind, args, v.arguments[0])
  if (helper && args) {
    const prevArgs = input.saved !== undefined ? toArgs(input.kind, input.saved) : null
    args.forEach((a, i) => {
      if (i < v.arguments.length) p.patch(v.arguments[i], a, prevArgs?.[i])
      else {
        const lastArg = v.arguments[v.arguments.length - 1]
        const pos = lastArg ? p.abs(lastArg.end) : p.abs(v.callee.end) + 1
        p.insert(pos, (lastArg ? ', ' : '') + p.print(a, ''))
      }
    })
  } else {
    const raw = input.kind === 'path' ? [...input.value] : input.value
    p.patch(v, raw, input.saved)
  }
  const out = p.apply()
  const start = p.abs(call.node.start)
  const oldEnd = p.abs(call.node.end)
  const newEnd = oldEnd + (out.length - code.length)
  const ls = lineStartOf(code, start)
  const le = (s: string, e: number) => {
    const i = s.indexOf('\n', e)
    return i < 0 ? s.length : i
  }
  return {
    code: out,
    changed: out !== code,
    line: lineOf(code, start),
    before: code.slice(ls, le(code, oldEnd)),
    after: out.slice(ls, le(out, newEnd)),
  }
}

/** Print a plain value as a literal in the style of `code` (quotes, leading zeros). Pass `file` to read quotes from the AST. */
export function printValue(v: any, code: string, file?: string): string {
  return new Patcher(code, { code, offset: 0 }, detectStyle(code, file)).print(v, '')
}

// What transform() and camera() fill in for a key the call leaves out.
const DEFAULTS: Partial<Record<Kind, Record<string, unknown>>> = {
  transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
  camera: { position: [0, 0, 5], target: [0, 0, 0], fov: 50 },
}

/** Keys the call left out and that still hold their default stay out: Save adds no scale: [1, 1, 1]. */
function dropDefaults(kind: Kind, args: any[], node: Node | undefined) {
  const defs = DEFAULTS[kind]
  const obj = args[0]
  if (!defs || !obj || typeof obj !== 'object') return
  const src = node ? unwrap(node) : undefined
  const written = new Set<string>()
  if (src?.type === 'ObjectExpression')
    for (const prop of src.properties) {
      const k = prop.key?.type === 'Identifier' ? prop.key.name : prop.key?.value
      if (typeof k === 'string') written.add(k)
    }
  for (const k of Object.keys(defs)) if (!written.has(k) && equal(obj[k], defs[k])) delete obj[k]
}
