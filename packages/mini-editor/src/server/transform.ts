// Build-time transforms shared by the Vite plugin, the Next loader and the Babel plugin.
import MagicString from 'magic-string'
import { isMarkup, parseBlock, scan, walk, type Node, type TuneCall } from './ast'
import { rootId } from './guard'

interface Edit { start: number; end: number; text: string }
export interface Transformed { code: string; map: any }

function applyEdits(code: string, edits: Edit[], file: string, header = ''): Transformed {
  const ms = new MagicString(code)
  for (const e of edits) {
    if (e.start === e.end) ms.appendLeft(e.start, e.text)
    else ms.overwrite(e.start, e.end, e.text)
  }
  if (header) {
    const m = /^(\s*(?:(['"])use [a-z ]+\2;?\s*)+)/.exec(code)
    if (m) ms.appendLeft(m[0].length, header)
    else ms.prepend(header)
  }
  return { code: ms.toString(), map: ms.generateMap({ source: file, includeContent: true, hires: true }) }
}

export const mightHaveTune = (code: string) => code.includes('@qbeka/mini-editor') || /\btune\s*\(/.test(code)

/** Production: tune(id, value, opts) becomes (value) and the tune import goes away. */
export function strip(code: string, file: string): Transformed | null {
  if (!mightHaveTune(code) || isMarkup(file)) return null
  const s = scan(code, file)
  if (!s.calls.length && !s.imports.length) return null
  const edits: Edit[] = []
  for (const c of s.calls) {
    const off = c.block.offset
    const value = c.value ? code.slice(off + c.value.start, off + c.value.end) : 'undefined'
    edits.push({ start: off + c.node.start, end: off + c.node.end, text: `(${value})` })
  }
  for (const imp of s.imports) edits.push(...dropTuneImport(code, imp))
  return applyEdits(code, edits, file)
}

function dropTuneImport(code: string, imp: Node): Edit[] {
  const keep = imp.specifiers.filter((sp: Node) => !(sp.type === 'ImportSpecifier' && (sp.imported.name ?? sp.imported.value) === 'tune'))
  if (keep.length === imp.specifiers.length) return []
  if (!keep.length) {
    let end = imp.end
    if (code[end] === '\n') end++
    return [{ start: imp.start, end, text: '' }]
  }
  const names = keep.map((sp: Node) => code.slice(sp.start, sp.end))
  const typeKw = imp.importKind === 'type' ? 'type ' : ''
  return [{ start: imp.start, end: imp.end, text: `import ${typeKw}{ ${names.join(', ')} } from ${code.slice(imp.source.start, imp.source.end)}` }]
}

const FN_TYPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression', 'ObjectMethod', 'ClassMethod', 'ClassPrivateMethod'])
const CONDITIONAL = new Set(['IfStatement', 'ConditionalExpression', 'LogicalExpression', 'ForStatement', 'ForInStatement', 'ForOfStatement', 'WhileStatement', 'DoWhileStatement', 'SwitchCase', 'TryStatement', 'CatchClause'])

function fnName(fn: Node, parent: Node | undefined, grand: Node | undefined): string | undefined {
  if (fn.id?.name) return fn.id.name
  if (parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier') return parent.id.name
  // memo(() => ...), forwardRef(function (...) {...})
  if (parent?.type === 'CallExpression' && grand?.type === 'VariableDeclarator' && grand.id.type === 'Identifier') return grand.id.name
  if (parent?.type === 'ExportDefaultDeclaration') return 'Default'
}

/** Is this call at the top level of a React component or hook body? */
export function inComponentTopLevel(c: TuneCall): boolean {
  const st = c.enclosing
  let fi = -1
  for (let i = st.length - 1; i >= 0; i--) if (FN_TYPES.has(st[i].type)) { fi = i; break }
  if (fi < 0) return false
  for (let i = fi + 1; i < st.length; i++) if (CONDITIONAL.has(st[i].type)) return false
  const name = fnName(st[fi], st[fi - 1], st[fi - 2])
  return !!name && (/^[A-Z]/.test(name) || /^use[A-Z0-9]/.test(name))
}

export interface DevTransformOptions {
  root: string
  /** Inject an endpoint for the save server (Next, Metro sidecar). */
  endpoint?: string
  /** Metro devices mode only: a phone on the LAN cannot read the token from /ping, so the bundle carries it. */
  token?: string
  react?: boolean
  /** Tag HTML and SVG elements in JSX with where they are written (data-me-src), for Pick. Off for React Native. */
  tags?: boolean
}

// Elements that reach the DOM. R3F's lowercase elements (mesh, group) are not here: they must not get the attribute.
const HOST = new Set(
  ('a abbr address article aside audio b blockquote body button canvas caption code dd details dialog div dl dt em fieldset figcaption figure footer ' +
    'form h1 h2 h3 h4 h5 h6 header hr i iframe img input label legend li main mark menu nav ol optgroup option output p picture pre progress q ' +
    's section select small span strong sub summary sup table tbody td textarea tfoot th thead time tr u ul video ' +
    'svg path circle rect g line polyline polygon ellipse text tspan defs use mask clipPath linearGradient radialGradient stop').split(' '),
)

/** Dev: the JSX elements that become DOM nodes, tagged with file:line:col so a picked element knows its source. */
export function sourceTags(code: string, file: string, rel: string): Edit[] {
  if (!/\.[jt]sx$/.test(file) || !/<[a-z]/.test(code) || /["\\]/.test(rel)) return []
  let ast: Node
  try {
    ast = parseBlock(code, file)
  } catch {
    return []
  }
  // three.js has Line, Path and Audio too: in a scene file those are R3F objects, which must not get the attribute
  const scene = /from\s+['"](three|@react-three\/[\w-]+)['"]/.test(code)
  const edits: Edit[] = []
  walk(ast, (n) => {
    if (n.type !== 'JSXOpeningElement' || n.name.type !== 'JSXIdentifier' || !HOST.has(n.name.name) || !n.loc) return
    if (scene && (n.name.name === 'line' || n.name.name === 'path' || n.name.name === 'audio')) return
    if (n.attributes.some((a: Node) => a.type === 'JSXAttribute' && a.name?.name === 'data-me-src')) return
    edits.push({ start: n.name.end, end: n.name.end, text: ` data-me-src="${rel.split('\\').join('/')}:${n.loc.start.line}:${n.loc.start.column + 1}"` })
  })
  return edits
}

/** Development: add the call site as a hint, and turn component-level calls into a hook. */
export function devTransform(code: string, file: string, o: DevTransformOptions): Transformed | null {
  const rel = file.startsWith(o.root) ? file.slice(o.root.length).replace(/^[/\\]/, '') : file
  const tags = o.tags === false || isMarkup(file) ? [] : sourceTags(code, file, rel)
  if (!mightHaveTune(code) || isMarkup(file)) return tags.length ? applyEdits(code, tags, file) : null
  const s = scan(code, file)
  // a file that only calls start() (Next's instrumentation-client) still needs to know where the sidecar is
  if (!s.calls.length) return tags.length || (o.endpoint && s.imports.length) ? applyEdits(code, tags, file, o.endpoint && s.imports.length ? endpointHeader(o) : '') : null
  const react = o.react ?? (/\.[jt]sx$/.test(file) || /from\s+['"]react['"]/.test(code))
  const edits: Edit[] = [...tags]
  let usesHook = false
  for (const c of s.calls) {
    const args = c.node.arguments
    const last = args[args.length - 1]
    const line = lineOf(code, c.node.start)
    const loc = JSON.stringify(`${rel}:${line}`)
    edits.push({ start: last.end, end: last.end, text: args.length >= 3 ? `, ${loc}` : args.length === 2 ? `, undefined, ${loc}` : `, undefined, undefined, ${loc}` })
    if (react && inComponentTopLevel(c)) {
      usesHook = true
      edits.push({ start: c.node.callee.start, end: c.node.callee.end, text: '__useTune' })
    }
  }
  let header = ''
  if (usesHook) header += `import "@qbeka/mini-editor";\nimport { useTune as __useTune } from "@qbeka/mini-editor/react";\n`
  return applyEdits(code, edits, file, header + endpointHeader(o))
}

function endpointHeader(o: DevTransformOptions) {
  if (!o.endpoint) return ''
  // The sidecar may bind a later port than the one configured; the client finds it by pinging for this
  // root's id (a hash, so the path is not exposed).
  let header = `globalThis.__MINI_EDITOR_ENDPOINT__ ??= ${JSON.stringify(o.endpoint)};\n`
  header += `globalThis.__MINI_EDITOR_ROOT_ID__ ??= ${JSON.stringify(rootId(o.root))};\n`
  if (o.token) header += `globalThis.__MINI_EDITOR_TOKEN__ = ${JSON.stringify(o.token)};\n`
  return header
}

function lineOf(code: string, pos: number) {
  let n = 1
  for (let i = 0; i < pos; i++) if (code.charCodeAt(i) === 10) n++
  return n
}
