// Parsing and locating tune() calls. Node only (dev server, build plugins, CLI).
import { parse, type ParserPlugin } from '@babel/parser'
import { HELPERS } from '../kinds'

export type Node = any

export interface Block {
  code: string
  offset: number // where this block starts in the original file
}

export interface TuneCall {
  node: Node
  id: string
  value: Node | undefined
  opts: Node | undefined
  block: Block
  enclosing: Node[] // ancestor stack, outermost first
}

export interface Scan {
  calls: TuneCall[]
  tuneNames: Set<string>
  helperNames: Map<string, string> // local -> helper
  imports: Node[] // import declarations from mini-editor
  blocks: { block: Block; ast: Node }[]
}

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi
const SKIP_KEYS = new Set(['loc', 'start', 'end', 'extra', 'leadingComments', 'trailingComments', 'innerComments', 'comments', 'tokens', 'range'])

export function isMarkup(file: string) {
  return /\.(html?|vue|svelte|astro)$/i.test(file)
}

/** Split a file into parseable script blocks (whole file for JS/TS, <script> bodies for markup). */
export function blocksOf(code: string, file: string): Block[] {
  if (!isMarkup(file)) return [{ code, offset: 0 }]
  const out: Block[] = []
  for (const m of code.matchAll(SCRIPT_RE)) {
    const attrs = m[1]
    if (/\bsrc\s*=/.test(attrs) || /type\s*=\s*["']?(importmap|application\/json|application\/ld\+json|text\/template)/i.test(attrs)) continue
    const start = m.index! + m[0].indexOf('>') + 1
    out.push({ code: m[2], offset: start })
  }
  return out
}

function pluginsFor(file: string, code: string): ParserPlugin[] {
  if (/\.(ts|mts|cts)$/.test(file)) return ['typescript']
  if (/\.tsx$/.test(file)) return ['typescript', 'jsx']
  if (isMarkup(file)) return /lang=["']ts/.test(code) ? ['typescript'] : []
  return ['jsx']
}

export function parseBlock(code: string, file: string): Node {
  return parse(code, {
    sourceType: 'unambiguous',
    plugins: pluginsFor(file, code),
    errorRecovery: true,
    allowReturnOutsideFunction: true,
    allowAwaitOutsideFunction: true,
  })
}

export function walk(node: Node, fn: (n: Node, stack: Node[]) => void, stack: Node[] = []) {
  if (!node || typeof node.type !== 'string') return
  fn(node, stack)
  stack.push(node)
  for (const key in node) {
    if (SKIP_KEYS.has(key)) continue
    const v = node[key]
    if (Array.isArray(v)) {
      for (const c of v) if (c && typeof c.type === 'string') walk(c, fn, stack)
    } else if (v && typeof v.type === 'string') walk(v, fn, stack)
  }
  stack.pop()
}

export const isMiniEditorSource = (s: string) => s === '@qbeka/mini-editor' || /(^|\/)mini-editor(\/dist\/(index|dev)\.js)?$/.test(s)

export function stringValue(n: Node): string | undefined {
  if (!n) return
  if (n.type === 'StringLiteral') return n.value
  if (n.type === 'TemplateLiteral' && n.expressions.length === 0) return n.quasis[0].value.cooked
}

export function scan(code: string, file: string): Scan {
  const tuneNames = new Set<string>()
  const helperNames = new Map<string, string>()
  const imports: Node[] = []
  const blocks = blocksOf(code, file).map((block) => ({ block, ast: parseBlock(block.code, file) }))

  for (const { ast } of blocks) {
    for (const st of ast.program.body) {
      if (st.type !== 'ImportDeclaration' || !isMiniEditorSource(st.source.value)) continue
      imports.push(st)
      for (const s of st.specifiers) {
        if (s.type !== 'ImportSpecifier') continue
        const imported = s.imported.name ?? s.imported.value
        if (imported === 'tune') tuneNames.add(s.local.name)
        if ((HELPERS as readonly string[]).includes(imported)) helperNames.set(s.local.name, imported)
      }
    }
  }
  if (tuneNames.size === 0) tuneNames.add('tune')
  if (helperNames.size === 0) for (const h of HELPERS) helperNames.set(h, h)

  const calls: TuneCall[] = []
  for (const { block, ast } of blocks) {
    walk(ast.program, (n, stack) => {
      if (n.type !== 'CallExpression' || n.callee.type !== 'Identifier' || !tuneNames.has(n.callee.name)) return
      const id = stringValue(n.arguments[0])
      if (id === undefined) return
      calls.push({ node: n, id, value: n.arguments[1], opts: n.arguments[2], block, enclosing: stack.slice() })
    })
  }
  return { calls, tuneNames, helperNames, imports, blocks }
}

/** Strip TS wrappers and parentheses around an expression. */
export function unwrap(n: Node): Node {
  while (n && (n.type === 'TSAsExpression' || n.type === 'TSSatisfiesExpression' || n.type === 'TSNonNullExpression' || n.type === 'ParenthesizedExpression' || n.type === 'TSTypeAssertion')) n = n.expression
  return n
}

export const UNKNOWN = Symbol('unknown')

/** Fold a constant expression to a JS value, or UNKNOWN. */
export function evaluate(n: Node): any {
  n = unwrap(n)
  if (!n) return UNKNOWN
  switch (n.type) {
    case 'NumericLiteral': return n.value
    case 'StringLiteral': return n.value
    case 'BooleanLiteral': return n.value
    case 'NullLiteral': return null
    case 'TemplateLiteral': return n.expressions.length ? UNKNOWN : n.quasis[0].value.cooked
    case 'UnaryExpression': {
      const v = evaluate(n.argument)
      if (typeof v !== 'number') return UNKNOWN
      return n.operator === '-' ? -v : n.operator === '+' ? v : UNKNOWN
    }
    case 'BinaryExpression': {
      const a = evaluate(n.left), b = evaluate(n.right)
      if (typeof a !== 'number' || typeof b !== 'number') return UNKNOWN
      switch (n.operator) {
        case '+': return a + b
        case '-': return a - b
        case '*': return a * b
        case '/': return a / b
        case '**': return a ** b
      }
      return UNKNOWN
    }
    case 'MemberExpression':
      if (n.object.type === 'Identifier' && n.object.name === 'Math' && n.property.type === 'Identifier' && !n.computed) {
        const v = (Math as any)[n.property.name]
        return typeof v === 'number' ? v : UNKNOWN
      }
      return UNKNOWN
    case 'ArrayExpression': {
      const out: any[] = []
      for (const e of n.elements) {
        const v = evaluate(e)
        if (v === UNKNOWN) return UNKNOWN
        out.push(v)
      }
      return out
    }
    case 'ObjectExpression': {
      const out: any = {}
      for (const p of n.properties) {
        if (p.type !== 'ObjectProperty' || p.computed) return UNKNOWN
        const k = p.key.type === 'Identifier' ? p.key.name : p.key.value
        const v = evaluate(p.value)
        if (v === UNKNOWN) return UNKNOWN
        out[k] = v
      }
      return out
    }
  }
  return UNKNOWN
}
