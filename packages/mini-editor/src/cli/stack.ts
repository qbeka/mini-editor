// Stack detection and config wiring for `init` and `clean`. Plain text edits, no AST, with a
// clear message when a config has a shape we do not recognise.
import fs from 'node:fs'
import path from 'node:path'

export type Stack = 'next' | 'vite' | 'expo' | 'plain'

export interface Project {
  root: string
  stack: Stack
  pkg: any | null
  pm: 'pnpm' | 'yarn' | 'bun' | 'npm'
  r3f: boolean
  react: boolean
}

export function detect(root: string): Project {
  const pjPath = path.join(root, 'package.json')
  const pkg = fs.existsSync(pjPath) ? JSON.parse(fs.readFileSync(pjPath, 'utf8')) : null
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies }
  const has = (n: string) => n in deps
  const stack: Stack = has('next') ? 'next' : has('expo') || has('react-native') ? 'expo' : has('vite') ? 'vite' : 'plain'
  let pm: Project['pm'] = 'npm'
  let dir = root
  for (let i = 0; i < 5; i++) {
    if (fs.existsSync(path.join(dir, 'pnpm-lock.yaml')) || fs.existsSync(path.join(dir, 'pnpm-workspace.yaml'))) { pm = 'pnpm'; break }
    if (fs.existsSync(path.join(dir, 'yarn.lock'))) { pm = 'yarn'; break }
    if (fs.existsSync(path.join(dir, 'bun.lockb')) || fs.existsSync(path.join(dir, 'bun.lock'))) { pm = 'bun'; break }
    if (fs.existsSync(path.join(dir, 'package-lock.json'))) { pm = 'npm'; break }
    const up = path.dirname(dir)
    if (up === dir) break
    dir = up
  }
  return { root, stack, pkg, pm, r3f: has('@react-three/fiber'), react: has('react') }
}

export function findFile(root: string, names: string[]) {
  for (const n of names) {
    const p = path.join(root, n)
    if (fs.existsSync(p)) return p
  }
  return null
}

const VITE_CONFIGS = ['vite.config.ts', 'vite.config.mts', 'vite.config.js', 'vite.config.mjs']
const NEXT_CONFIGS = ['next.config.ts', 'next.config.mjs', 'next.config.js', 'next.config.cjs']
const METRO_CONFIGS = ['metro.config.js', 'metro.config.cjs']

export interface Change { file: string; note: string }

// ---------- Vite
export function wireVite(root: string): Change {
  const file = findFile(root, VITE_CONFIGS)
  if (!file) throw new Error('No vite.config found. Add miniEditor() from "@qbeka/mini-editor/vite" to your plugins.')
  let s = fs.readFileSync(file, 'utf8')
  if (s.includes('@qbeka/mini-editor/vite')) return { file, note: 'already wired' }
  if (!/plugins\s*:\s*\[/.test(s)) throw new Error(`${path.basename(file)} has no plugins array. Add miniEditor() from "@qbeka/mini-editor/vite" by hand.`)
  s = s.replace(/plugins\s*:\s*\[/, (m) => `${m}miniEditor(), `)
  s = addImport(s, `import { miniEditor } from '@qbeka/mini-editor/vite'`)
  fs.writeFileSync(file, s)
  return { file, note: 'added miniEditor() to plugins' }
}

export function unwireVite(root: string): Change | null {
  const file = findFile(root, VITE_CONFIGS)
  if (!file) return null
  let s = fs.readFileSync(file, 'utf8')
  if (!s.includes('@qbeka/mini-editor/vite')) return null
  s = s.replace(/^import\s*\{\s*miniEditor\s*\}\s*from\s*['"]@qbeka\/mini-editor\/vite['"];?\r?\n/m, '')
  s = s.replace(/miniEditor\([^)]*\)\s*,\s*/g, '').replace(/,\s*miniEditor\([^)]*\)/g, '').replace(/miniEditor\([^)]*\)/g, '')
  fs.writeFileSync(file, s)
  return { file, note: 'removed miniEditor()' }
}

// Configs init writes when the project has none; clean deletes them when they are still untouched.
const CREATED_NEXT = `import { withMiniEditor } from '@qbeka/mini-editor/next'\n\nexport default withMiniEditor({})\n`
const CREATED_METRO = `const { getDefaultConfig } = require('expo/metro-config')\nconst { withMiniEditor } = require('@qbeka/mini-editor/metro')\n\nmodule.exports = withMiniEditor(getDefaultConfig(__dirname))\n`

// ---------- Next
export function wireNext(root: string): Change {
  let file = findFile(root, NEXT_CONFIGS)
  if (!file) {
    file = path.join(root, 'next.config.mjs')
    fs.writeFileSync(file, CREATED_NEXT)
    return { file, note: 'created' }
  }
  let s = fs.readFileSync(file, 'utf8')
  if (s.includes('@qbeka/mini-editor/next')) return { file, note: 'already wired' }
  const cjs = /module\.exports\s*=/.test(s)
  if (cjs) {
    s = s.replace(/module\.exports\s*=\s*([\s\S]*?)(;?)\s*$/, (_m, e, semi) => `module.exports = withMiniEditor(${e.trim()})${semi}\n`)
    s = inStyle(s, `const { withMiniEditor } = require('@qbeka/mini-editor/next')`) + '\n' + s
  } else if (/export\s+default\s+/.test(s)) {
    s = s.replace(/export\s+default\s+([\s\S]*?)(;?)\s*$/, (_m, e, semi) => `export default withMiniEditor(${e.trim()})${semi}\n`)
    s = addImport(s, `import { withMiniEditor } from '@qbeka/mini-editor/next'`)
  } else throw new Error(`Could not find the export in ${path.basename(file)}. Wrap it with withMiniEditor() from "@qbeka/mini-editor/next".`)
  fs.writeFileSync(file, s)
  return { file, note: 'wrapped with withMiniEditor()' }
}

// ---------- Expo / Metro
export function wireMetro(root: string): Change {
  let file = findFile(root, METRO_CONFIGS)
  if (!file) {
    file = path.join(root, 'metro.config.js')
    fs.writeFileSync(file, CREATED_METRO)
    return { file, note: 'created' }
  }
  let s = fs.readFileSync(file, 'utf8')
  if (s.includes('@qbeka/mini-editor/metro')) return { file, note: 'already wired' }
  if (!/module\.exports\s*=/.test(s)) throw new Error(`Could not find module.exports in ${path.basename(file)}. Wrap it with withMiniEditor() from "@qbeka/mini-editor/metro".`)
  s = s.replace(/module\.exports\s*=\s*([\s\S]*?)(;?)\s*$/, (_m, e, semi) => `module.exports = withMiniEditor(${e.trim()})${semi}\n`)
  s = inStyle(s, `const { withMiniEditor } = require('@qbeka/mini-editor/metro')`) + '\n' + s
  fs.writeFileSync(file, s)
  return { file, note: 'wrapped with withMiniEditor()' }
}

// Next runs instrumentation-client before the app on every page: the editor comes up there, before any tune().
const BOOT_LINES = `import { start } from '@qbeka/mini-editor'\n\n// mini-editor: the editor in dev, an empty function in production\nstart()\n`
const BOOT_FILES = ['instrumentation-client.ts', 'instrumentation-client.js', 'src/instrumentation-client.ts', 'src/instrumentation-client.js']

export function wireNextBoot(root: string): Change {
  let file = findFile(root, BOOT_FILES)
  if (!file) {
    const dir = fs.existsSync(path.join(root, 'src/app')) || fs.existsSync(path.join(root, 'src/pages')) ? 'src/' : ''
    file = path.join(root, `${dir}instrumentation-client.${fs.existsSync(path.join(root, 'tsconfig.json')) ? 'ts' : 'js'}`)
    fs.writeFileSync(file, BOOT_LINES)
    return { file, note: 'created, brings up the editor on every page' }
  }
  const s = fs.readFileSync(file, 'utf8')
  if (s.includes('@qbeka/mini-editor')) return { file, note: 'already wired' }
  fs.writeFileSync(file, addImport(s, `import { start } from '@qbeka/mini-editor'`).replace(/\s*$/, `\n\n// mini-editor: the editor in dev, an empty function in production\nstart()${styleOf(s).semi ? ';' : ''}\n`))
  return { file, note: 'added start()' }
}

export function unwireNextBoot(root: string): Change | null {
  const file = findFile(root, BOOT_FILES)
  if (!file) return null
  const s = fs.readFileSync(file, 'utf8')
  if (!s.includes('@qbeka/mini-editor')) return null
  if (s === BOOT_LINES) {
    fs.unlinkSync(file)
    return { file, note: 'removed' }
  }
  const out = s
    .replace(/^import \{ start \} from ['"]@qbeka\/mini-editor['"];?\r?\n/m, '')
    .replace(/\n*\/\/ mini-editor: the editor in dev, an empty function in production\r?\nstart\(\);?\r?\n?/, '\n')
  fs.writeFileSync(file, out)
  return { file, note: 'removed start()' }
}

/** Undo wireNext / wireMetro: drop the require/import and unwrap the call. */
export function unwrapConfig(root: string, names: string[], mod: string): Change | null {
  const file = findFile(root, names)
  if (!file) return null
  let s = fs.readFileSync(file, 'utf8')
  if (!s.includes(mod)) return null
  if (s === CREATED_NEXT || s === CREATED_METRO) {
    fs.unlinkSync(file)
    return { file, note: 'removed' }
  }
  s = s.replace(new RegExp(`^.*['"]${mod.replace('/', '\\/')}['"].*\\r?\\n`, 'm'), '')
  s = unwrapCall(s, 'withMiniEditor')
  fs.writeFileSync(file, s)
  return { file, note: 'removed withMiniEditor()' }
}

function unwrapCall(s: string, name: string) {
  const i = s.indexOf(name + '(')
  if (i < 0) return s
  let depth = 0, j = i + name.length
  for (; j < s.length; j++) {
    if (s[j] === '(') depth++
    else if (s[j] === ')' && --depth === 0) break
  }
  let inner = s.slice(i + name.length + 1, j).trim()
  // withMiniEditor(config, { ...opts }) keeps only the config
  let d = 0
  for (let k = 0; k < inner.length; k++) {
    const c = inner[k]
    if ('([{'.includes(c)) d++
    else if (')]}'.includes(c)) d--
    else if (c === ',' && d === 0) {
      inner = inner.slice(0, k).trim()
      break
    }
  }
  return s.slice(0, i) + inner + s.slice(j + 1)
}

export const NEXT_FILES = NEXT_CONFIGS
export const METRO_FILES = METRO_CONFIGS

/** The file's own style: double quotes and semicolons when its imports use them. */
function styleOf(s: string) {
  const first = /^(?:import .*|.*require\(.*)$/m.exec(s)?.[0] ?? ''
  return { double: /from\s+"|require\("/.test(first), semi: /;\s*$/.test(first) }
}
function inStyle(s: string, line: string) {
  const st = styleOf(s)
  return (st.double ? line.replace(/'/g, '"') : line) + (st.semi ? ';' : '')
}

function addImport(s: string, raw: string) {
  const line = inStyle(s, raw)
  const imports = [...s.matchAll(/^import .*$/gm)]
  if (!imports.length) return line + '\n' + s
  const last = imports[imports.length - 1]
  const at = last.index! + last[0].length
  return s.slice(0, at) + '\n' + line + s.slice(at)
}

// ---------- AGENTS.md section
const START = '<!-- mini-editor:start -->'
const END = '<!-- mini-editor:end -->'

export function writeAgents(root: string, body: string): Change {
  const file = path.join(root, 'AGENTS.md')
  const block = `${START}\n${body.trim()}\n${END}\n`
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, block)
    return { file, note: 'created' }
  }
  let s = fs.readFileSync(file, 'utf8')
  if (s.includes(START)) s = s.replace(new RegExp(`${START}[\\s\\S]*?${END}\\n?`), block)
  else s = s.replace(/\s*$/, '\n\n') + block
  fs.writeFileSync(file, s)
  return { file, note: 'added mini-editor section' }
}

export function removeAgents(root: string): Change | null {
  const file = path.join(root, 'AGENTS.md')
  if (!fs.existsSync(file)) return null
  const s = fs.readFileSync(file, 'utf8')
  if (!s.includes(START)) return null
  const out = s.replace(new RegExp(`\\n*${START}[\\s\\S]*?${END}\\n?`), '\n').replace(/^\n+/, '')
  if (!out.trim()) fs.unlinkSync(file)
  else fs.writeFileSync(file, out.replace(/\n+$/, '\n'))
  return { file, note: 'removed mini-editor section' }
}
