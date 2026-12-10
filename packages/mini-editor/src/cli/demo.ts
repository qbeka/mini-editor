// `init --demo`: one working tunable in the user's own app (a corner badge whose radius, colour and spring
// are tune() values), opened in the panel on first load. Every edit is an exact insertion that `clean`
// takes out again, so the project comes back byte for byte.
import fs from 'node:fs'
import path from 'node:path'
import type { Change } from './stack'

export const DEMO_ID = 'demo.spring'
const MARK = '// mini-editor:demo'
const HEAD_MARK = '// Added by `mini-editor init --demo`.'
const HEAD = `${HEAD_MARK} \`npx mini-editor clean\` removes it.`
const DEMO_NAMES = ['mini-editor-demo.ts', 'mini-editor-demo.js', 'mini-editor-demo.tsx', 'mini-editor-demo.jsx']
const SCRIPT_TAG = '<script type="module" src="./mini-editor-demo.js"></script>'
const JSX_TAG = '<MiniEditorDemo />'

// The overlay reads these sessionStorage keys when it mounts: open the panel on the spring row once.
const OPEN_ONCE = (indent: string) =>
  [
    `try {`,
    `  if (!localStorage.getItem('mini-editor:demo')) {`,
    `    localStorage.setItem('mini-editor:demo', '1')`,
    `    sessionStorage.setItem('mini-editor:open', '1')`,
    `    sessionStorage.setItem('mini-editor:selected', '${DEMO_ID}')`,
    `  }`,
    `} catch {}`,
  ].map((l) => indent + l).join('\n')

const BOUNCE = (ts: boolean) => `function bounce(el${ts ? ': HTMLElement | null' : ''}, s${ts ? ': { stiffness: number; damping: number; mass: number }' : ''}) {
  if (!el) return
  let x = 0.7, v = 0, last = performance.now()
  const step = (now${ts ? ': number' : ''}) => {
    const dt = Math.min(0.032, (now - last) / 1000)
    last = now
    v += ((-s.stiffness * (x - 1) - s.damping * v) / s.mass) * dt
    x += v * dt
    el.style.transform = \`scale(\${x})\`
    if (Math.abs(v) > 0.001 || Math.abs(x - 1) > 0.001) requestAnimationFrame(step)
    else el.style.transform = ''
  }
  requestAnimationFrame(step)
}`

/** A framework-free module: Vite (any framework) and plain HTML. */
export function vanillaDemo(ts: boolean, host: 'vite' | 'plain') {
  // Vite drops the block from production builds; a plain page checks for the dev runtime (the stub has none).
  const guard = host === 'vite' ? 'import.meta.env.DEV' : 'globalThis.__MINI_EDITOR__'
  const v = ts ? '(v: any)' : '(v)'
  return `${ts && host === 'vite' ? '/// <reference types="vite/client" />\n' : ''}${HEAD}
import { spring, tune } from '@qbeka/mini-editor'

const radius = tune('demo.radius', 14, { min: 0, max: 28 })
const color = tune('demo.color', '#2f6bff')
const pop = tune('${DEMO_ID}', spring({ stiffness: 320, damping: 14 }))

${BOUNCE(ts)}

if (${guard}) {
${OPEN_ONCE('  ')}
  document.getElementById('mini-editor-demo')?.remove()
  const el = document.createElement('button')
  el.id = 'mini-editor-demo'
  el.textContent = 'Tune me'
  Object.assign(el.style, { position: 'fixed', left: '16px', bottom: '16px', zIndex: '2147483000', padding: '10px 14px', border: '0', font: '500 13px/1 system-ui, sans-serif', color: '#fff', background: color, borderRadius: radius + 'px', cursor: 'pointer' })
  el.onclick = () => bounce(el, pop)
  document.body.append(el)
  tune.on('demo.radius', ${v} => (el.style.borderRadius = v + 'px'))
  tune.on('demo.color', ${v} => (el.style.background = v))
  tune.on('${DEMO_ID}', ${v} => bounce(el, v))
}
`
}

/** A client component for the Next app router. */
export function nextDemo(ts: boolean) {
  return `'use client'
${HEAD}
import { useEffect, useRef } from 'react'
import { spring, tune } from '@qbeka/mini-editor'

if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
${OPEN_ONCE('  ')}
}

${BOUNCE(ts)}

export default function MiniEditorDemo() {
  const radius = tune('demo.radius', 14, { min: 0, max: 28 })
  const color = tune('demo.color', '#2f6bff')
  const pop = tune('${DEMO_ID}', spring({ stiffness: 320, damping: 14 }))
  const ref = useRef${ts ? '<HTMLButtonElement>' : ''}(null)
  useEffect(() => bounce(ref.current, pop), [pop])
  if (process.env.NODE_ENV === 'production') return null
  return (
    <button
      ref={ref}
      onClick={() => bounce(ref.current, pop)}
      style={{ position: 'fixed', left: 16, bottom: 16, zIndex: 2147483000, padding: '10px 14px', border: 0, font: '500 13px/1 system-ui, sans-serif', color: '#fff', background: color, borderRadius: radius, cursor: 'pointer' }}
    >
      Tune me
    </button>
  )
}
`
}

/** Insert a line after the last import (or at the top). removeLineExact() is its exact inverse. */
export function insertLine(s: string, line: string) {
  const imports = [...s.matchAll(/^import\b[^\n]*$/gm)]
  // Multi-line imports end on a line with `from '...'`; find the end of the statement that holds the last `import`.
  let at = 0
  if (imports.length) {
    const last = imports[imports.length - 1]
    const from = /from\s+['"][^'"]+['"];?[^\n]*$|^import\s+['"][^'"]+['"];?[^\n]*$/m
    let end = last.index! + last[0].length
    if (!from.test(last[0])) {
      const rest = s.slice(last.index!)
      const m = /from\s+['"][^'"]+['"];?[^\n]*/.exec(rest)
      if (m) end = last.index! + m.index + m[0].length
    }
    at = end
    if (s[at] === '\n') return s.slice(0, at + 1) + line + '\n' + s.slice(at + 1)
    return s.slice(0, at) + '\n' + line + s.slice(at)
  }
  // keep 'use client' and friends first
  const m = /^((['"])use [a-z ]+\2;?[^\n]*\n)+/.exec(s)
  at = m ? m[0].length : 0
  return s.slice(0, at) + line + '\n' + s.slice(at)
}

export function removeLineExact(s: string, line: string) {
  if (s.includes(line + '\n')) return s.replace(line + '\n', '')
  if (s.includes('\n' + line)) return s.replace('\n' + line, '')
  return s
}

function demoFile(dir: string, ext: string) {
  return path.join(dir, `mini-editor-demo.${ext}`)
}

function write(file: string, body: string): Change | null {
  if (fs.existsSync(file)) return null
  fs.writeFileSync(file, body)
  return { file, note: 'demo badge' }
}

// ---------- Vite: import the demo from the entry module that index.html loads
export function viteEntry(root: string): string | null {
  const html = path.join(root, 'index.html')
  if (!fs.existsSync(html)) return null
  const m = /<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["']([^"']+)["']|<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*\btype=["']module["']/.exec(fs.readFileSync(html, 'utf8'))
  const src = m?.[1] ?? m?.[2]
  if (!src || /^https?:/.test(src)) return null
  const file = src.startsWith('/') ? path.join(root, src) : path.resolve(root, src)
  return fs.existsSync(file) ? file : null
}

export function demoVite(root: string): { changes: Change[]; note?: string } {
  const entry = viteEntry(root)
  if (!entry) return { changes: [], note: 'No module script in index.html, so no demo was added.' }
  const ts = /\.[cm]?tsx?$/.test(entry)
  const changes: Change[] = []
  const c = write(demoFile(path.dirname(entry), ts ? 'ts' : 'js'), vanillaDemo(ts, 'vite'))
  if (c) changes.push(c)
  const line = `import './mini-editor-demo' ${MARK}`
  const s = fs.readFileSync(entry, 'utf8')
  if (!s.includes(line)) {
    fs.writeFileSync(entry, insertLine(s, line))
    changes.push({ file: entry, note: 'imports the demo' })
  }
  return { changes }
}

// ---------- Next app router: a client component rendered in the root layout's <body>
const LAYOUTS = ['app/layout.tsx', 'app/layout.jsx', 'app/layout.js', 'src/app/layout.tsx', 'src/app/layout.jsx', 'src/app/layout.js']

export function demoNext(root: string): { changes: Change[]; note?: string } {
  const layout = LAYOUTS.map((f) => path.join(root, f)).find((f) => fs.existsSync(f))
  if (!layout) return { changes: [], note: 'No app/layout found, so no demo was added.' }
  const s = fs.readFileSync(layout, 'utf8')
  const body = /<body\b[^>]*>/.exec(s)
  if (!body) return { changes: [], note: `No <body> in ${path.basename(layout)}, so no demo was added.` }
  const ts = layout.endsWith('.tsx')
  const changes: Change[] = []
  const c = write(demoFile(path.dirname(layout), layout.endsWith('.tsx') ? 'tsx' : layout.endsWith('.jsx') ? 'jsx' : 'js'), nextDemo(ts))
  if (c) changes.push(c)
  if (!s.includes(JSX_TAG)) {
    const at = body.index + body[0].length
    const out = insertLine(s.slice(0, at) + JSX_TAG + s.slice(at), `import MiniEditorDemo from './mini-editor-demo' ${MARK}`)
    fs.writeFileSync(layout, out)
    changes.push({ file: layout, note: 'renders the demo' })
  }
  return { changes }
}

// ---------- Plain HTML: a module script before </body>
export function demoPlain(root: string): { changes: Change[]; note?: string } {
  const pages = fs.readdirSync(root).filter((f) => f.endsWith('.html'))
  const page = pages.includes('index.html') ? 'index.html' : pages[0]
  if (!page) return { changes: [], note: 'No .html page found, so no demo was added.' }
  const file = path.join(root, page)
  const s = fs.readFileSync(file, 'utf8')
  const changes: Change[] = []
  const c = write(demoFile(root, 'js'), vanillaDemo(false, 'plain'))
  if (c) changes.push(c)
  if (!s.includes(SCRIPT_TAG)) {
    const i = s.lastIndexOf('</body>')
    fs.writeFileSync(file, i >= 0 ? s.slice(0, i) + SCRIPT_TAG + s.slice(i) : s + SCRIPT_TAG)
    changes.push({ file, note: 'loads the demo' })
  }
  return { changes }
}

/** Undo every demo edit. Runs before clean inlines tune() so the demo file is deleted, not inlined. */
export function removeDemo(root: string, files: string[]): Change[] {
  const out: Change[] = []
  for (const f of files) {
    const name = path.basename(f)
    if (DEMO_NAMES.includes(name)) {
      const s = fs.readFileSync(f, 'utf8')
      if (s.includes(HEAD_MARK)) {
        fs.unlinkSync(f)
        out.push({ file: f, note: 'removed' })
      }
      continue
    }
    let s = fs.readFileSync(f, 'utf8')
    if (!s.includes(MARK) && !s.includes(SCRIPT_TAG)) continue
    const before = s
    s = removeLineExact(s, `import './mini-editor-demo' ${MARK}`)
    s = removeLineExact(s, `import MiniEditorDemo from './mini-editor-demo' ${MARK}`)
    s = s.replace(JSX_TAG, '').replace(SCRIPT_TAG, '')
    if (s !== before) {
      fs.writeFileSync(f, s)
      out.push({ file: f, note: 'removed the demo' })
    }
  }
  void root
  return out
}
