// `mini-editor clean`: inline every tune() literal, drop helpers where they can be evaluated,
// remove the imports, <TuneGizmos />, the import map entry and the vendored stub.
import MagicString from 'magic-string'
import { evaluate, isMarkup, scan, unwrap, UNKNOWN, walk, blocksOf, parseBlock, type Node } from '../server/ast'
import { printValue } from '../server/rewrite'
import * as values from '../values'

export interface CleanResult {
  code: string
  changed: boolean
  calls: number
  warnings: string[]
  /** Imports from mini-editor that had to stay (e.g. samplePath). */
  kept: string[]
}

const HELPER_FNS: Record<string, (...a: any[]) => any> = {
  spring: values.spring, bezier: values.bezier, path: values.path, box: values.box, transform: values.transform, camera: values.camera, uniforms: values.uniforms,
}

/** Remove [start, end) plus the line's leading indent and trailing newline when it is the only thing on it. */
function removeLine(ms: MagicString, code: string, start: number, end: number) {
  let a = start
  while (a > 0 && (code[a - 1] === ' ' || code[a - 1] === '\t')) a--
  const own = a === 0 || code[a - 1] === '\n'
  let b = end
  if (code[b] === ';') b++
  if (own && code[b] === '\n') b++
  ms.remove(own ? a : start, b)
}

const WRAPPERS = new Set(['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'ParenthesizedExpression', 'TSTypeAssertion'])
// Style keys whose value is a CSS string (Motion's `ease` takes the array, so it is not here).
const CSS_KEY = /^(transition|transitionTimingFunction|transition-timing-function|animation|animationTimingFunction|animation-timing-function|easing)$/
const keyName = (k: Node) => (k?.type === 'Identifier' ? k.name : k?.type === 'StringLiteral' ? k.value : undefined)

/** Parent of `n` past parentheses and TS wrappers, and the child that sits in it. */
function parentOf(n: Node, stack: Node[]): { p: Node | undefined; child: Node; i: number } {
  let i = stack.length - 1
  let child = n
  while (i >= 0 && WRAPPERS.has(stack[i].type)) child = stack[i--]
  return { p: stack[i], child, i }
}

/** Is this expression turned into a string where it stands (template literal, concatenation, CSS style key)? */
function stringUse(n: Node, stack: Node[]): boolean {
  const { p, child } = parentOf(n, stack)
  if (!p) return false
  if (p.type === 'TemplateLiteral') return true
  if (p.type === 'BinaryExpression' && p.operator === '+') return true
  if (p.type === 'CallExpression' && p.callee.type === 'Identifier' && p.callee.name === 'String' && p.arguments[0] === child) return true
  if (p.type === 'MemberExpression' && p.object === child && !p.computed && p.property.name === 'toString') return true
  if (p.type === 'ObjectProperty' && p.value === child && !p.computed && CSS_KEY.test(keyName(p.key) ?? '')) return true
  if (p.type === 'AssignmentExpression' && p.right === child && p.left.type === 'MemberExpression' && !p.left.computed && CSS_KEY.test(keyName(p.left.property) ?? '')) return true
  return false
}

/** `const name = <n>`: the binding name, if any. */
function bindingOf(n: Node, stack: Node[]): string | undefined {
  const { p, child } = parentOf(n, stack)
  if (p?.type === 'VariableDeclarator' && p.init === child && p.id.type === 'Identifier') return p.id.name
}

/** How a binding is used in this block: only as a string, only otherwise, both, or not at all. */
function usesOf(ast: Node, name: string): 'string' | 'other' | 'mixed' | 'none' {
  let str = 0, other = 0
  walk(ast.program, (n, stack) => {
    if (n.type !== 'Identifier' || n.name !== name) return
    const p = stack[stack.length - 1]
    if (!p) return
    if (p.type === 'VariableDeclarator' && p.id === n) return
    if ((p.type === 'MemberExpression' || p.type === 'OptionalMemberExpression') && p.property === n && !p.computed) return
    if ((p.type === 'ObjectProperty' || p.type === 'ObjectMethod') && p.key === n && !p.computed && !p.shorthand) return
    if (p.type === 'ObjectProperty' && p.shorthand && p.key === n) return
    if (p.type.startsWith('Import') || p.type.startsWith('Export') || p.type === 'TSTypeReference' || p.type === 'TSQualifiedName') return
    if (stringUse(n, stack)) str++
    else other++
  })
  return str && other ? 'mixed' : str ? 'string' : other ? 'other' : 'none'
}

function lineOf(code: string, pos: number) {
  let n = 1
  for (let i = 0; i < pos; i++) if (code.charCodeAt(i) === 10) n++
  return n
}

export function cleanSource(code: string, file: string): CleanResult {
  const warnings: string[] = []
  const kept = new Set<string>()
  const s = scan(code, file)
  const ms = new MagicString(code)
  const keptHelpers = new Set<string>()
  const done = new Set<Node>()

  // A bezier() turns into cubic-bezier(...) wherever it meets a string, so clean writes that string there.
  const bezierForm = (n: Node, stack: Node[], ast: Node): 'string' | 'array' | 'unknown' => {
    if (stringUse(n, stack)) return 'string'
    const name = bindingOf(n, stack)
    if (!name) return 'array'
    const u = usesOf(ast, name)
    return u === 'string' ? 'string' : u === 'other' ? 'array' : 'unknown'
  }

  const inlineHelper = (call: Node, off: number, form: 'string' | 'array' | 'unknown' = 'unknown'): string | null => {
    const name = s.helperNames.get(call.callee.name)
    if (!name) return null
    const args = call.arguments.map(evaluate)
    if (args.some((a: any) => a === UNKNOWN)) {
      keptHelpers.add(call.callee.name)
      return null
    }
    const v = HELPER_FNS[name](...args)
    if (name === 'bezier' && form === 'string') return printValue(`cubic-bezier(${v.join(', ')})`, code, file)
    if (name === 'bezier' && form === 'unknown') warnings.push(`${file}:${lineOf(code, off + call.start)} bezier() became an array. If it was used as a CSS string, write cubic-bezier(${v.join(', ')}).`)
    if (name === 'path' && args[1]?.closed) warnings.push(`${file}:${lineOf(code, off + call.start)} a closed path became a plain array; samplePath() now treats it as open.`)
    return printValue(name === 'path' ? [...v] : JSON.parse(JSON.stringify(v)), code, file)
  }

  const astOf = (block: unknown) => s.blocks.find((b) => b.block === block)!.ast

  for (const c of s.calls) {
    const off = c.block.offset
    if (!c.value) continue
    const v = unwrap(c.value)
    let text = code.slice(off + c.value.start, off + c.value.end)
    if (v.type === 'CallExpression' && v.callee.type === 'Identifier' && s.helperNames.has(v.callee.name)) {
      done.add(v)
      const form = bezierForm(c.node, c.enclosing, astOf(c.block))
      const inlined = inlineHelper(v, off, form)
      text = inlined ?? text
      // `${tune('x', bezier(...))}` inside an untagged template: write the CSS text into the template itself.
      const { p, child, i } = parentOf(c.node, c.enclosing)
      if (inlined && form === 'string' && p?.type === 'TemplateLiteral' && c.enclosing[i - 1]?.type !== 'TaggedTemplateExpression') {
        const k = p.expressions.indexOf(child)
        const css = inlined.slice(1, -1)
        if (k >= 0 && !/[`$\\]/.test(css)) {
          ms.overwrite(off + p.quasis[k].end, off + p.quasis[k + 1].start, css)
          continue
        }
      }
    }
    ms.overwrite(off + c.node.start, off + c.node.end, text)
  }

  // helper calls outside tune()
  for (const { block, ast } of s.blocks) {
    walk(ast.program, (n, stack) => {
      if (n.type !== 'CallExpression' || done.has(n) || n.callee.type !== 'Identifier' || !s.helperNames.has(n.callee.name)) return
      if (!s.imports.length) return
      const inside = s.calls.some((c) => c.node.start <= n.start && c.node.end >= n.end && c.block === block)
      if (inside) return
      const text = inlineHelper(n, block.offset, bezierForm(n, stack, ast))
      if (text) ms.overwrite(block.offset + n.start, block.offset + n.end, text)
    })
  }

  // imports
  for (const imp of s.imports) {
    const off = s.blocks.find((b) => b.ast.program.body.includes(imp))!.block.offset
    const keep = imp.specifiers.filter((sp: Node) => {
      if (sp.type !== 'ImportSpecifier') return true
      const imported = sp.imported.name ?? sp.imported.value
      if (imported === 'tune') return false
      if (imported in HELPER_FNS) return keptHelpers.has(sp.local.name)
      if (imp.importKind === 'type' || sp.importKind === 'type') return false
      return true
    })
    keep.forEach((sp: Node) => kept.add(sp.local.name))
    if (!keep.length) removeLine(ms, code, off + imp.start, off + imp.end)
    else if (keep.length !== imp.specifiers.length) {
      ms.overwrite(off + imp.start, off + imp.end, `import { ${keep.map((sp: Node) => code.slice(off + sp.start, off + sp.end)).join(', ')} } from ${code.slice(off + imp.source.start, off + imp.source.end)}`)
    }
  }

  // mini-editor/r3f: drop the import and every <TuneGizmos />
  for (const { block, ast } of s.blocks) {
    const off = block.offset
    for (const st of ast.program.body) {
      if (st.type === 'ImportDeclaration' && /^(@qbeka\/)?mini-editor\/(r3f|react)$/.test(st.source.value)) removeLine(ms, code, off + st.start, off + st.end)
    }
    walk(ast.program, (n, stack) => {
      if (n.type !== 'JSXElement' || n.openingElement.name.name !== 'TuneGizmos') return
      // {cond && <TuneGizmos />} goes as a whole
      const parent = stack[stack.length - 1], grand = stack[stack.length - 2]
      let target = n
      if (parent?.type === 'JSXExpressionContainer') target = parent
      else if (parent?.type === 'LogicalExpression' && grand?.type === 'JSXExpressionContainer') target = grand
      let start = off + target.start
      while (start > 0 && (code[start - 1] === ' ' || code[start - 1] === '\t')) start--
      let end = off + target.end
      if (code[end] === '\n' && code[start - 1] === '\n') end++
      ms.remove(start, end)
    })
  }

  let out = ms.toString()
  if (isMarkup(file)) out = dropImportMap(out)
  return { code: out, changed: out !== code, calls: s.calls.length, warnings, kept: [...kept] }
}

/** Remove "@qbeka/mini-editor" from <script type="importmap">; the tag goes if it was the only entry. */
export function dropImportMap(html: string) {
  // Only the tag's own line break goes, so the next line keeps its indent.
  return html.replace(/[ \t]*<script\s+type=["']importmap["']\s*>([\s\S]*?)<\/script>[ \t]*\r?\n?/gi, (m, json) => {
    try {
      const map = JSON.parse(json)
      if (!map.imports || !('@qbeka/mini-editor' in map.imports)) return m
      delete map.imports['@qbeka/mini-editor']
      if (!Object.keys(map.imports).length && Object.keys(map).length === 1) return ''
      return m.replace(json, JSON.stringify(map))
    } catch {
      return m
    }
  })
}

export { blocksOf, parseBlock }
