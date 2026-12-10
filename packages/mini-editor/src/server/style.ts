// Save for picked elements: write tuned CSS values into the rule that set them, the JSX style prop, or the
// element's text. Text edits only: everything outside the touched declarations keeps its bytes.
import fs from 'node:fs'
import path from 'node:path'
import { blocksOf, parseBlock, walk, type Node } from './ast'
import { RewriteError } from './rewrite'
import { assertWritable } from './handler'

export interface StyleChange {
  /** What the row set: a property or shorthand such as padding, padding-block, gap, or text for copy. */
  name: string
  /** The CSS longhands that name covers. */
  longhands: string[]
  /** New value as CSS text (or the new copy). */
  value: string
  /** The value before tuning, for copy and for the diff. */
  before?: string
}

export interface StyleTarget {
  /** A stylesheet rule: the file (root-relative or a dev-server URL path) and its selector as the browser reports it. */
  rule?: { file: string; selector: string; media?: string }
  /** The JSX element: file:line:col from data-me-src. */
  src?: string
}

export interface StyleBody extends StyleTarget {
  changes: StyleChange[]
  /** A plain page's .html file, for copy text (plain pages have no source tags). */
  page?: string
  dry?: boolean
}

export interface StyleResult {
  ok: true
  file: string
  diff: { line: number; before: string; after: string }[]
}

const NAME = /^-?[a-z][a-z-]*$/
// No way out of the declaration: no ; { } < or comment, no newline, nothing huge.
const VALUE = /^[^;{}<>\n\r\\]*$/

export function checkChanges(changes: unknown): StyleChange[] {
  if (!Array.isArray(changes) || !changes.length || changes.length > 40) throw new RewriteError('The save request has no changes.', 400)
  return changes.map((c: any) => {
    if (!c || typeof c.name !== 'string' || typeof c.value !== 'string' || !Array.isArray(c.longhands)) throw new RewriteError('A change in the save request is malformed.', 400)
    if (c.name === 'text') {
      if (c.value.length > 2000 || typeof c.before !== 'string' || /[<>{}]/.test(c.value)) throw new RewriteError('Copy text can not hold <, >, { or }.', 400)
      return { name: 'text', longhands: [], value: c.value, before: c.before }
    }
    if (!NAME.test(c.name) || !c.longhands.every((l: unknown) => typeof l === 'string' && NAME.test(l))) throw new RewriteError(`"${String(c.name).slice(0, 40)}" is not a CSS property.`, 400)
    if (c.value.length > 300 || !VALUE.test(c.value) || c.value.includes('/*')) throw new RewriteError(`${c.name} needs a plain CSS value.`, 400)
    return { name: c.name, longhands: c.longhands.slice(0, 8), value: c.value.trim(), before: typeof c.before === 'string' ? c.before : undefined }
  })
}

// ---------- CSS

interface Decl { name: string; value: string; start: number; end: number; vStart: number; vEnd: number }
interface Rule { selector: string; open: number; close: number; decls: Decl[]; media: string }

const norm = (s: string) => s.replace(/\s+/g, ' ').replace(/\s*([>+~,])\s*/g, '$1').replace(/"/g, "'").trim()

/** Rules with their declarations, at any depth (@media, @supports, @layer, nesting). Comments and strings are skipped. */
export function cssRules(code: string): Rule[] {
  const out: Rule[] = []
  const stack: { selector: string; open: number; decls: Decl[] }[] = []
  let i = 0, segStart = 0
  const n = code.length
  while (i < n) {
    const c = code[i]
    if (c === '/' && code[i + 1] === '*') {
      const e = code.indexOf('*/', i + 2)
      i = e < 0 ? n : e + 2
      continue
    }
    if (c === '"' || c === "'") {
      const q = c
      i++
      while (i < n && code[i] !== q) i += code[i] === '\\' ? 2 : 1
      i++
      continue
    }
    if (c === '{') {
      const sel = code.slice(segStart, i).replace(/\/\*[\s\S]*?\*\//g, '').trim()
      stack.push({ selector: sel, open: i, decls: [] })
      segStart = i + 1
    } else if (c === ';' || c === '}') {
      const seg = code.slice(segStart, i)
      const top = stack[stack.length - 1]
      const m = /^(\s*)(-?[a-zA-Z][\w-]*)\s*:/.exec(seg.replace(/\/\*[\s\S]*?\*\//g, (s) => ' '.repeat(s.length)))
      if (top && m) {
        const start = segStart + m[1].length
        const vStart = segStart + m[0].length + (seg.slice(m[0].length).length - seg.slice(m[0].length).trimStart().length)
        let vEnd = segStart + seg.trimEnd().length
        top.decls.push({ name: m[2].toLowerCase(), value: code.slice(vStart, vEnd), start, end: c === ';' ? i + 1 : vEnd, vStart, vEnd })
      }
      if (c === '}') {
        const r = stack.pop()
        if (r && !r.selector.startsWith('@')) out.push({ selector: r.selector, open: r.open, close: i, decls: r.decls, media: mediaOf(stack.map((s) => s.selector)) })
      }
      segStart = i + 1
    }
    i++
  }
  return out
}

const BOX: Record<string, string[]> = {
  padding: ['padding-top', 'padding-right', 'padding-bottom', 'padding-left'],
  margin: ['margin-top', 'margin-right', 'margin-bottom', 'margin-left'],
  inset: ['top', 'right', 'bottom', 'left'],
  'border-width': ['border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width'],
  'border-color': ['border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color'],
  'border-radius': ['border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius'],
}
const LOGICAL: Record<string, [number, number]> = { block: [0, 2], inline: [1, 3] }

function expand(v: string): string[] | null {
  const p = v.trim().split(/\s+/)
  if (p.length < 1 || p.length > 4 || v.includes('/') || v.includes('(')) return null
  const [a, b = a, c = a, d = b] = p
  return [a, b, c, d]
}
function collapse([a, b, c, d]: string[]): string {
  if (b === d) {
    if (a === c) return a === b ? a : `${a} ${b}`
    return `${a} ${b} ${c}`
  }
  return `${a} ${b} ${c} ${d}`
}

/** Set one change inside a rule: replace the declaration, edit a box shorthand in place, or add the declaration. */
function setInRule(code: string, rule: Rule, ch: StyleChange): { code: string; at: number } {
  const replace = (d: Decl, v: string) => ({ code: code.slice(0, d.vStart) + v + code.slice(d.vEnd), at: d.vStart })
  const last = (name: string) => [...rule.decls].reverse().find((d) => d.name === name)
  const own = last(ch.name)
  if (own) return replace(own, ch.value)
  // padding-block / padding-inline / one side, written through a box shorthand
  for (const [short, sides] of Object.entries(BOX)) {
    const d = last(short)
    if (!d) continue
    const logical = ch.name.startsWith(short + '-') ? LOGICAL[ch.name.slice(short.length + 1)] : undefined
    const idx = logical ?? (ch.longhands.length === 1 ? [sides.indexOf(ch.longhands[0])] : null)
    if (!idx || idx.some((k) => k < 0)) continue
    const parts = expand(d.value)
    if (!parts) break
    for (const k of idx) parts[k] = ch.value
    return replace(d, collapse(parts))
  }
  // every longhand written out on its own
  const each = ch.longhands.map((l) => last(l))
  if (ch.longhands.length > 1 && each.every(Boolean)) {
    let s = code
    for (const d of each.sort((a, b) => b!.vStart - a!.vStart)) s = s.slice(0, d!.vStart) + ch.value + s.slice(d!.vEnd)
    return { code: s, at: each[0]!.vStart }
  }
  // add it after the last declaration, in the rule's own layout
  const lastDecl = rule.decls[rule.decls.length - 1]
  const body = code.slice(rule.open + 1, rule.close)
  if (!lastDecl || !body.includes('\n')) {
    const at = lastDecl ? lastDecl.end : rule.open + 1
    const semi = lastDecl && code[lastDecl.end - 1] !== ';' ? ';' : ''
    const text = `${semi} ${ch.name}: ${ch.value};`
    const tail = lastDecl ? '' : ' '
    return { code: code.slice(0, at) + text + tail + code.slice(at), at: at + semi.length + 1 }
  }
  const lineStart = code.lastIndexOf('\n', lastDecl.start) + 1
  const indent = code.slice(lineStart, lastDecl.start)
  const semi = code[lastDecl.end - 1] !== ';' ? ';' : ''
  const text = `${semi}\n${indent}${ch.name}: ${ch.value};`
  return { code: code.slice(0, lastDecl.end) + text + code.slice(lastDecl.end), at: lastDecl.end + semi.length + 1 + indent.length }
}

/**
 * CSS modules rename .card in dev: Vite to ._card_x1y2z, Turbopack to .page-module__x1y2z__card, Next's webpack
 * to .page_card__x1y2z. Match the name the source wrote.
 */
export const unhash = (s: string) =>
  s
    .replace(/\.[\w-]+-module__[\w-]+?__([A-Za-z][\w-]*)/g, '.$1')
    .replace(/\._([A-Za-z][\w-]*?)_[\w-]{5,}/g, '.$1')
    .replace(/\.[A-Za-z][\w-]*?_([A-Za-z][\w-]*?)__[\w-]{5}\b/g, '.$1')

/** The module file a hashed class names (page-module__ or page_), to pick between files with the same rule. */
const moduleOf = (s: string) => /\.([\w-]+?)-module__/.exec(s)?.[1] ?? /\.([A-Za-z][\w-]*?)_[A-Za-z][\w-]*?__[\w-]{5}\b/.exec(s)?.[1]

const SKIP = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.expo', '.turbo', 'coverage', '.vercel', '.output', 'out'])
function cssFiles(dir: string, out: string[] = [], depth = 0): string[] {
  if (depth > 10) return out
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue
    const p = path.join(dir, e.name)
    if (e.isDirectory() && !SKIP.has(e.name)) cssFiles(p, out, depth + 1)
    else if (e.isFile() && e.name.endsWith('.css')) out.push(p)
  }
  return out
}

/** The stylesheet that holds this rule, when the browser could not say (Next and webpack serve bundled CSS). */
export function searchRule(root: string, selector: string): string {
  const hits = cssFiles(root).filter((f) => {
    try {
      findRule(fs.readFileSync(f, 'utf8'), selector)
      return true
    } catch {
      return false
    }
  })
  if (hits.length > 1) {
    const mod = moduleOf(selector)
    const named = mod ? hits.filter((f) => path.basename(f).startsWith(mod + '.module.')) : []
    if (named.length === 1) return named[0]
    throw new RewriteError(`"${unhash(selector)}" is in ${hits.length} stylesheets. Copy the prompt instead.`, 409)
  }
  if (!hits.length) throw new RewriteError(`Could not find "${unhash(selector)}" in this project's stylesheets.`, 404)
  return hits[0]
}

/** The @media conditions around a rule, joined and without spaces, to compare with the browser's mediaText. */
export const mediaOf = (outer: string[]) =>
  outer
    .filter((s) => /^@media\b/i.test(s))
    .map((s) => s.slice(6).replace(/\s+/g, '').toLowerCase())
    .join('&')

/**
 * The rule with this selector. media is the @media chain the browser matched it in ('' at the top level); a
 * file often repeats a selector inside breakpoints, and without media the last copy wins.
 */
export function findRule(code: string, selector: string, media?: string): Rule {
  const rules = cssRules(code)
  const want = norm(selector)
  let hits = rules.filter((r) => norm(r.selector) === want)
  if (!hits.length) hits = rules.filter((r) => norm(r.selector) === norm(unhash(selector)))
  if (typeof media === 'string') {
    const m = media.replace(/\s+/g, '').toLowerCase()
    const same = hits.filter((r) => r.media === m)
    if (same.length) hits = same
  }
  if (!hits.length) throw new RewriteError(`Could not find "${selector}" in the stylesheet.`, 404)
  return hits[hits.length - 1]
}

export function patchCss(code: string, selector: string, changes: StyleChange[], media?: string) {
  let s = code
  let first = -1
  for (const ch of changes) {
    const r = setInRule(s, findRule(s, selector, media), ch)
    s = r.code
    if (first < 0 || r.at < first) first = r.at
  }
  return { code: s, at: first }
}

// ---------- JSX

const camel = (p: string) => p.replace(/-([a-z])/g, (_, c) => c.toUpperCase())
const UNITLESS = new Set(['opacity', 'z-index', 'font-weight', 'line-height', 'flex', 'order'])

/** The JSX value for a CSS value: a number for px and unitless numbers, else a string in the file's quotes. */
function jsxValue(name: string, v: string, quote: string) {
  const px = /^(-?[\d.]+)px$/.exec(v)
  if (px && name !== 'line-height') return String(Number(px[1]))
  if (UNITLESS.has(name) && /^-?[\d.]+$/.test(v)) return v
  return quote + v.replace(new RegExp(quote, 'g'), '\\' + quote) + quote
}

function elementAt(code: string, file: string, line: number, col: number): { el: Node; offset: number } {
  for (const b of blocksOf(code, file)) {
    let found: Node | null = null
    walk(parseBlock(b.code, file).program, (n) => {
      if (!found && n.type === 'JSXElement' && n.openingElement.loc.start.line === line && n.openingElement.loc.start.column + 1 === col) found = n
    })
    if (found) return { el: found, offset: b.offset }
  }
  throw new RewriteError('That element moved in its file since the page loaded. Reload and pick it again.', 409)
}

export function patchJsx(code: string, file: string, line: number, col: number, changes: StyleChange[]) {
  const { el } = elementAt(code, file, line, col)
  const quote = /style=\{\{[^}]*"/.test(code) || (code.match(/"/g)?.length ?? 0) > (code.match(/'/g)?.length ?? 0) ? '"' : "'"
  const edits: { start: number; end: number; text: string }[] = []
  const open = el.openingElement
  const styleAttr = open.attributes.find((a: Node) => a.type === 'JSXAttribute' && a.name.name === 'style')
  const obj = styleAttr?.value?.type === 'JSXExpressionContainer' && styleAttr.value.expression.type === 'ObjectExpression' ? styleAttr.value.expression : null
  if (styleAttr && !obj) throw new RewriteError('Its style prop is an expression, not an object, so Save can not edit it. Copy the prompt instead.', 409)
  const add: string[] = []
  for (const ch of changes) {
    if (ch.name === 'text') {
      const t = el.children.find((c: Node) => c.type === 'JSXText' && c.value.trim() === ch.before?.trim())
      if (!t) throw new RewriteError('Its text is not a plain string in the JSX, so Save can not edit it.', 409)
      const raw: string = code.slice(t.start, t.end)
      edits.push({ start: t.start, end: t.end, text: raw.replace(raw.trim(), ch.value) })
      continue
    }
    const key = camel(ch.name)
    const prop = obj?.properties.find((p: Node) => p.type === 'ObjectProperty' && ((p.key.type === 'Identifier' && p.key.name === key) || (p.key.type === 'StringLiteral' && p.key.value === key)))
    if (prop) {
      const v = prop.value
      const literal = v.type === 'NumericLiteral' || v.type === 'StringLiteral' || (v.type === 'TemplateLiteral' && !v.expressions.length)
      if (!literal) throw new RewriteError(`${key} is set by an expression there. Tune its tune() value, or copy the prompt.`, 409)
      edits.push({ start: v.start, end: v.end, text: jsxValue(ch.name, ch.value, v.type === 'StringLiteral' ? code[v.start] : quote) })
    } else add.push(`${key}: ${jsxValue(ch.name, ch.value, quote)}`)
  }
  if (add.length) {
    if (obj) {
      const lastProp = obj.properties[obj.properties.length - 1]
      if (!lastProp) edits.push({ start: obj.start + 1, end: obj.start + 1, text: ` ${add.join(', ')} ` })
      else {
        const between = code.slice(lastProp.end, obj.end - 1)
        const multiline = code.slice(obj.start, obj.end).includes('\n')
        const comma = between.trimStart().startsWith(',')
        if (multiline) {
          const ls = code.lastIndexOf('\n', lastProp.start) + 1
          const indent = code.slice(ls, lastProp.start)
          edits.push({ start: lastProp.end + (comma ? between.indexOf(',') + 1 : 0), end: lastProp.end + (comma ? between.indexOf(',') + 1 : 0), text: `${comma ? '' : ','}\n${indent}${add.join(`,\n${indent}`)}${comma ? ',' : ''}` })
        } else edits.push({ start: lastProp.end, end: lastProp.end, text: `, ${add.join(', ')}` })
      }
    } else edits.push({ start: open.name.end, end: open.name.end, text: ` style={{ ${add.join(', ')} }}` })
  }
  edits.sort((a, b) => b.start - a.start)
  let s = code
  for (const e of edits) s = s.slice(0, e.start) + e.text + s.slice(e.end)
  return { code: s, at: Math.min(...edits.map((e) => e.start)) }
}

// ---------- HTML text (plain pages have no source tags)

export function patchHtmlText(code: string, before: string, after: string) {
  const want = before.trim()
  const re = new RegExp(`>(\\s*)${want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s*)<`, 'g')
  const hits = [...code.matchAll(re)]
  if (hits.length !== 1) throw new RewriteError(hits.length ? 'That text appears more than once in the page. Copy the prompt instead.' : 'Could not find that text in the page.', 409)
  const m = hits[0]
  const at = m.index! + 1 + m[1].length
  return { code: code.slice(0, at) + after + code.slice(at + want.length), at }
}

// ---------- save

const lineAt = (code: string, at: number) => code.slice(0, at).split('\n').length
const lineText = (code: string, line: number) => code.split('\n')[line - 1] ?? ''

export function resolveInRoot(root: string, file: string): string {
  if (typeof file !== 'string' || !file || file.length > 1000 || file.includes('\0')) throw new RewriteError('The save request names no file.', 400)
  // Vite dev ids are absolute paths, link hrefs are URL paths from the root
  const abs = path.isAbsolute(file) && path.resolve(file).startsWith(path.resolve(root) + path.sep) ? path.resolve(file) : path.resolve(root, '.' + path.sep + file.replace(/^[/\\]+/, ''))
  if (!abs.startsWith(path.resolve(root) + path.sep)) throw new RewriteError('That file is outside the project root.', 403)
  return abs
}

export function saveStyle(root: string, body: StyleBody, onWrite?: (file: string, code: string) => void): StyleResult {
  const changes = checkChanges(body?.changes)
  const text = changes.filter((c) => c.name === 'text')
  const css = changes.filter((c) => c.name !== 'text')
  let file: string
  let run: (code: string) => { code: string; at: number }
  if (body.src) {
    const m = /^(.+\.[cm]?[jt]sx?):(\d+):(\d+)$/.exec(body.src)
    if (!m) throw new RewriteError('The save request names no element.', 400)
    file = resolveInRoot(root, m[1])
    run = (code) => patchJsx(code, file, +m[2], +m[3], changes)
  } else if (body.rule) {
    if (text.length) throw new RewriteError('Copy text is saved through its element, not a rule.', 400)
    file = body.rule.file ? resolveInRoot(root, String(body.rule.file).split('?')[0]) : searchRule(root, String(body.rule.selector ?? ''))
    if (!/\.(css|html?)$/.test(file)) throw new RewriteError('Save writes rules in .css and .html files.', 400)
    const selector = body.rule.selector
    if (typeof selector !== 'string' || !selector || selector.length > 500) throw new RewriteError('The save request names no rule.', 400)
    const media = typeof body.rule.media === 'string' ? body.rule.media.slice(0, 500) : undefined
    run = (code) => {
      if (file.endsWith('.css')) return patchCss(code, selector, css, media)
      // a <style> block inside the page
      for (const m of code.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
        const start = m.index! + m[0].indexOf('>') + 1
        try {
          const r = patchCss(m[1], selector, css, media)
          return { code: code.slice(0, start) + r.code + code.slice(start + m[1].length), at: start + r.at }
        } catch {}
      }
      throw new RewriteError(`Could not find "${selector}" in the page's <style>.`, 404)
    }
  } else if (body.page && text.length === changes.length) {
    file = resolveInRoot(root, String(body.page).split('?')[0])
    if (!/\.html?$/.test(file)) throw new RewriteError('Copy text on a plain page is saved into its .html file.', 400)
    run = (code) => {
      let r = { code, at: -1 }
      for (const t of text) {
        const n = patchHtmlText(r.code, t.before ?? '', t.value)
        r = { code: n.code, at: r.at < 0 ? n.at : Math.min(r.at, n.at) }
      }
      return r
    }
  } else throw new RewriteError('Nothing on the page says where this element comes from. Copy the prompt instead.', 404)
  if (!fs.existsSync(file)) throw new RewriteError(`${path.relative(root, file)} does not exist.`, 404)
  if (/\.css$/.test(file)) {
    // assertWritable only knows script and markup extensions
    const real = fs.realpathSync(file)
    if (!real.startsWith(fs.realpathSync(root) + path.sep) || real.split(path.sep).includes('node_modules')) throw new RewriteError('That file is outside the project root.', 403)
  } else assertWritable(root, file)
  const code = fs.readFileSync(file, 'utf8')
  const r = run(code)
  const line = lineAt(r.code, r.at)
  if (!body.dry && r.code !== code) {
    onWrite?.(file, r.code)
    fs.writeFileSync(file, r.code)
  }
  return { ok: true, file: path.relative(root, file), diff: [{ line, before: lineText(code, line), after: lineText(r.code, line) }] }
}
