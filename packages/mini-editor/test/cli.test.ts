// init and clean on throwaway projects: wiring goes in, and clean takes every trace out again.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { cleanSource } from '../src/cli/clean'

const CLI = path.join(__dirname, '../dist/cli.js')
const run = (cwd: string, ...args: string[]) => execFileSync('node', [CLI, ...args, '--no-install'], { cwd, encoding: 'utf8' })

function project(files: Record<string, string>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-editor-cli-'))
  for (const [f, s] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true })
    fs.writeFileSync(path.join(dir, f), s)
  }
  return dir
}
const read = (dir: string, f: string) => fs.readFileSync(path.join(dir, f), 'utf8')

describe('vite', () => {
  const viteConfig = `import { defineConfig } from 'vite'\nimport react from '@vitejs/plugin-react'\n\nexport default defineConfig({\n  plugins: [react()],\n})\n`
  const app = [
    `import { tune, spring, bezier } from '@qbeka/mini-editor'`,
    `export function Card() {`,
    `  const s = tune('card.spring', spring({ stiffness: 240, damping: 19 }))`,
    `  const e = tune('card.ease', bezier(0.16, 1, 0.3, 1))`,
    `  return <div style={{ borderRadius: tune('card.radius', 16) }} />`,
    `}`,
    ``,
  ].join('\n')

  it('init wires the plugin and AGENTS.md, clean restores everything', () => {
    const dir = project({ 'package.json': JSON.stringify({ dependencies: { react: '19' }, devDependencies: { vite: '8' } }), 'vite.config.ts': viteConfig, 'src/Card.tsx': app })
    const out = run(dir, 'init')
    expect(out).toContain('Vite')
    expect(read(dir, 'vite.config.ts')).toContain(`plugins: [miniEditor(), react()]`)
    expect(read(dir, 'vite.config.ts')).toContain(`import { miniEditor } from '@qbeka/mini-editor/vite'`)
    const agents = read(dir, 'AGENTS.md')
    expect(agents).toContain('<!-- mini-editor:start -->')
    expect(agents.split('\n').length).toBeLessThanOrEqual(62)

    run(dir, 'clean')
    expect(read(dir, 'vite.config.ts')).toBe(viteConfig)
    expect(fs.existsSync(path.join(dir, 'AGENTS.md'))).toBe(false)
    expect(read(dir, 'src/Card.tsx')).toBe([
      `export function Card() {`,
      `  const s = { type: 'spring', stiffness: 240, damping: 19, mass: 1 }`,
      `  const e = [0.16, 1, 0.3, 1]`,
      `  return <div style={{ borderRadius: 16 }} />`,
      `}`,
      ``,
    ].join('\n'))
  })

  it('keeps an existing AGENTS.md and only removes its own section', () => {
    const dir = project({ 'package.json': JSON.stringify({ devDependencies: { vite: '8' } }), 'vite.config.js': `export default { plugins: [] }\n`, 'AGENTS.md': '# Project\n\nBe nice.\n' })
    run(dir, 'init')
    expect(read(dir, 'AGENTS.md')).toContain('Be nice.')
    expect(read(dir, 'AGENTS.md')).toContain('mini-editor:start')
    run(dir, 'clean')
    expect(read(dir, 'AGENTS.md')).toBe('# Project\n\nBe nice.\n')
  })
})

describe('plain HTML', () => {
  const html = `<!doctype html>\n<html><body>\n<script type="module">\n  import { tune, bezier } from '@qbeka/mini-editor'\n  const e = tune('hero.ease', bezier(0.2, 0.8, 0.2, 1))\n  const c = tune('hero.bg', '#f4f1ea')\n</script>\n</body></html>\n`
  it('init vendors the stub and an import map; clean removes both', () => {
    const dir = project({ 'index.html': html })
    run(dir, 'init')
    expect(fs.statSync(path.join(dir, 'mini-editor.js')).size).toBeLessThan(2500)
    expect(read(dir, 'index.html')).toContain(`"@qbeka/mini-editor": "./mini-editor.js"`)
    const out = run(dir, 'clean')
    expect(out).toContain('cubic-bezier(0.2, 0.8, 0.2, 1)') // the bezier note
    expect(fs.existsSync(path.join(dir, 'mini-editor.js'))).toBe(false)
    expect(read(dir, 'index.html')).toBe(`<!doctype html>\n<html><body>\n<script type="module">\n  const e = [0.2, 0.8, 0.2, 1]\n  const c = '#f4f1ea'\n</script>\n</body></html>\n`)
  })
})

describe('next and metro configs', () => {
  it('next: wrap and unwrap', () => {
    const cfg = `/** @type {import('next').NextConfig} */\nconst nextConfig = { reactStrictMode: true }\n\nexport default nextConfig\n`
    const dir = project({ 'package.json': JSON.stringify({ dependencies: { next: '16', react: '19' } }), 'next.config.mjs': cfg })
    run(dir, 'init')
    expect(read(dir, 'next.config.mjs')).toContain('export default withMiniEditor(nextConfig)')
    run(dir, 'clean')
    expect(read(dir, 'next.config.mjs')).toBe(cfg)
  })
  it('next: instrumentation-client brings the editor up, and clean takes it out again', () => {
    const fresh = project({ 'package.json': JSON.stringify({ dependencies: { next: '16', react: '19' } }), 'tsconfig.json': '{}', 'src/app/page.tsx': 'export default function P() { return null }\n' })
    run(fresh, 'init')
    expect(read(fresh, 'src/instrumentation-client.ts')).toContain(`import { start } from '@qbeka/mini-editor'`)
    run(fresh, 'clean')
    expect(fs.existsSync(path.join(fresh, 'src/instrumentation-client.ts'))).toBe(false)
    const own = `import posthog from 'posthog-js'\n\nposthog.init('key')\n`
    const dir = project({ 'package.json': JSON.stringify({ dependencies: { next: '16', react: '19' } }), 'instrumentation-client.js': own })
    run(dir, 'init')
    expect(read(dir, 'instrumentation-client.js')).toBe(`import posthog from 'posthog-js'\nimport { start } from '@qbeka/mini-editor'\n\nposthog.init('key')\n\n// mini-editor: the editor in dev, an empty function in production\nstart()\n`)
    run(dir, 'clean')
    expect(read(dir, 'instrumentation-client.js')).toBe(own)
  })
  it('next: keeps the config double quotes and semicolons, and clean gives back the same bytes', () => {
    const cfg = `import type { NextConfig } from "next";\n\nconst nextConfig: NextConfig = {\n  reactStrictMode: true,\n};\n\nexport default nextConfig;\n`
    const dir = project({ 'package.json': JSON.stringify({ dependencies: { next: '16', react: '19' } }), 'next.config.ts': cfg })
    run(dir, 'init')
    expect(read(dir, 'next.config.ts')).toContain(`import { withMiniEditor } from "@qbeka/mini-editor/next";\n`)
    expect(read(dir, 'next.config.ts')).toContain('export default withMiniEditor(nextConfig);\n')
    run(dir, 'clean')
    expect(read(dir, 'next.config.ts')).toBe(cfg)
  })
  it('metro: wrap and unwrap', () => {
    const cfg = `const { getDefaultConfig } = require('expo/metro-config')\n\nmodule.exports = getDefaultConfig(__dirname)\n`
    const dir = project({ 'package.json': JSON.stringify({ dependencies: { expo: '58' } }), 'metro.config.js': cfg })
    run(dir, 'init')
    expect(read(dir, 'metro.config.js')).toContain('module.exports = withMiniEditor(getDefaultConfig(__dirname))')
    run(dir, 'clean')
    expect(read(dir, 'metro.config.js')).toBe(cfg)
  })
})

describe('cleanSource', () => {
  it('keeps imports that are still used, removes <TuneGizmos />', () => {
    const src = [
      `import { tune, path, samplePath } from '@qbeka/mini-editor'`,
      `import { TuneGizmos } from '@qbeka/mini-editor/r3f'`,
      `const p = tune('p', path([[0, 0, 0], [1, 1, 1]]))`,
      `export const at = (t) => samplePath(p, t)`,
      `export const Scene = ({ dev }) => (`,
      `  <group>`,
      `    {dev && <TuneGizmos />}`,
      `    <TuneGizmos />`,
      `  </group>`,
      `)`,
    ].join('\n')
    const r = cleanSource(src, 'a.jsx')
    expect(r.kept).toEqual(['samplePath'])
    expect(r.code).toBe([
      `import { samplePath } from '@qbeka/mini-editor'`,
      `const p = [[0, 0, 0], [1, 1, 1]]`,
      `export const at = (t) => samplePath(p, t)`,
      `export const Scene = ({ dev }) => (`,
      `  <group>`,
      `  </group>`,
      `)`,
    ].join('\n'))
  })
})

// ---------- init --demo: one badge with three tunables, and clean takes every byte of it out again
function snapshot(dir: string, out: Record<string, string> = {}, base = dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) snapshot(p, out, base)
    else out[path.relative(base, p)] = fs.readFileSync(p, 'utf8')
  }
  return out
}

function roundTrip(files: Record<string, string>, check: (dir: string, out: string) => void) {
  const dir = project(files)
  const before = snapshot(dir)
  const out = run(dir, 'init', '--demo')
  check(dir, out)
  run(dir, 'clean')
  expect(snapshot(dir)).toEqual(before)
}

describe('init --demo', () => {
  it('vite (React, TS): imports a badge from the entry in index.html', () => {
    const main = `import { StrictMode } from 'react'\nimport { createRoot } from 'react-dom/client'\nimport './index.css'\nimport App from './App.tsx'\n\ncreateRoot(document.getElementById('root')!).render(\n  <StrictMode>\n    <App />\n  </StrictMode>,\n)\n`
    roundTrip(
      {
        'package.json': JSON.stringify({ dependencies: { react: '19', 'react-dom': '19' }, devDependencies: { vite: '8' } }),
        'vite.config.ts': `import { defineConfig } from 'vite'\nimport react from '@vitejs/plugin-react'\n\nexport default defineConfig({\n  plugins: [react()],\n})\n`,
        'index.html': `<!doctype html>\n<html>\n  <body>\n    <div id="root"></div>\n    <script type="module" src="/src/main.tsx"></script>\n  </body>\n</html>\n`,
        'src/main.tsx': main,
        'src/App.tsx': `export default function App() {\n  return <h1>Hi</h1>\n}\n`,
      },
      (dir, out) => {
        expect(out).toContain('src/mini-editor-demo.ts  demo badge')
        expect(read(dir, 'src/main.tsx')).toBe(main.replace(`import App from './App.tsx'\n`, `import App from './App.tsx'\nimport './mini-editor-demo' // mini-editor:demo\n`))
        const demo = read(dir, 'src/mini-editor-demo.ts')
        expect(demo).toContain(`tune('demo.spring', spring({ stiffness: 320, damping: 14 }))`)
        expect(demo).toContain(`sessionStorage.setItem('mini-editor:selected', 'demo.spring')`)
        expect(demo).toContain(`sessionStorage.setItem('mini-editor:open', '1')`)
      },
    )
  })

  it('vite (vanilla JS, entry without imports)', () => {
    const main = `document.querySelector('#app').textContent = 'Hi'\n`
    roundTrip(
      {
        'package.json': JSON.stringify({ devDependencies: { vite: '8' } }),
        'vite.config.js': `export default { plugins: [] }\n`,
        'index.html': `<div id="app"></div><script src="./main.js" type="module"></script>`,
        'main.js': main,
      },
      (dir) => {
        expect(read(dir, 'main.js')).toBe(`import './mini-editor-demo' // mini-editor:demo\n` + main)
        expect(read(dir, 'mini-editor-demo.js')).not.toContain(' as any')
      },
    )
  })

  it('next app router: a client component in the layout body', () => {
    const layout = `import type { ReactNode } from 'react'\nimport './globals.css'\n\nexport default function RootLayout({ children }: { children: ReactNode }) {\n  return (\n    <html lang="en">\n      <body className="antialiased">{children}</body>\n    </html>\n  )\n}\n`
    roundTrip(
      {
        'package.json': JSON.stringify({ dependencies: { next: '16', react: '19' } }),
        'next.config.ts': `import type { NextConfig } from 'next'\n\nconst nextConfig: NextConfig = {}\n\nexport default nextConfig\n`,
        'app/layout.tsx': layout,
        'app/globals.css': `body { margin: 0 }\n`,
        'app/page.tsx': `export default function Page() {\n  return <h1>Hi</h1>\n}\n`,
      },
      (dir) => {
        const l = read(dir, 'app/layout.tsx')
        expect(l).toContain(`import './globals.css'\nimport MiniEditorDemo from './mini-editor-demo' // mini-editor:demo\n`)
        expect(l).toContain(`<body className="antialiased"><MiniEditorDemo />{children}</body>`)
        const demo = read(dir, 'app/mini-editor-demo.tsx')
        expect(demo.startsWith(`'use client'\n`)).toBe(true)
        expect(demo).toContain(`const pop = tune('demo.spring'`)
      },
    )
  })

  it('next with src/app and a JS layout', () => {
    roundTrip(
      {
        'package.json': JSON.stringify({ dependencies: { next: '16', react: '19' } }),
        'src/app/layout.js': `export default function RootLayout({ children }) {\n  return (\n    <html>\n      <body>\n        {children}\n      </body>\n    </html>\n  )\n}\n`,
      },
      (dir) => {
        expect(fs.existsSync(path.join(dir, 'src/app/mini-editor-demo.js'))).toBe(true)
        expect(read(dir, 'src/app/mini-editor-demo.js')).not.toContain('HTMLButtonElement')
        expect(read(dir, 'src/app/layout.js').startsWith(`import MiniEditorDemo from './mini-editor-demo' // mini-editor:demo\n`)).toBe(true)
      },
    )
  })

  it('plain HTML: a module script, plus the import map it needs', () => {
    const html = `<!doctype html>\n<html>\n  <body>\n    <h1>Hi</h1>\n  </body>\n</html>\n`
    roundTrip({ 'index.html': html }, (dir) => {
      const s = read(dir, 'index.html')
      expect(s).toContain(`<script type="module" src="./mini-editor-demo.js"></script></body>`)
      expect(s).toContain(`"@qbeka/mini-editor": "./mini-editor.js"`)
      expect(fs.existsSync(path.join(dir, 'mini-editor-demo.js'))).toBe(true)
    })
  })

  it('plain HTML with its own indented module script', () => {
    const html = `<!doctype html>\n<html>\n  <body>\n    <script type="module">\n      import { tune } from '@qbeka/mini-editor'\n      document.body.style.background = tune('page.bg', '#f4f1ea')\n    </script>\n  </body>\n</html>\n`
    const dir = project({ 'index.html': html })
    run(dir, 'init', '--demo')
    run(dir, 'clean')
    // the page's own tune() is inlined; everything init added is gone, indentation included
    expect(read(dir, 'index.html')).toBe(html.replace(`      import { tune } from '@qbeka/mini-editor'\n`, '').replace(`tune('page.bg', '#f4f1ea')`, `'#f4f1ea'`))
    expect(fs.readdirSync(dir).sort()).toEqual(['index.html'])
  })

  it('expo: a one-line note, nothing else changes', () => {
    const cfg = `const { getDefaultConfig } = require('expo/metro-config')\n\nmodule.exports = getDefaultConfig(__dirname)\n`
    roundTrip({ 'package.json': JSON.stringify({ dependencies: { expo: '58' } }), 'metro.config.js': cfg, 'App.tsx': `export default function App() {\n  return null\n}\n` }, (dir, out) => {
      expect(out).toContain('--demo is not available for Expo yet.')
      expect(fs.existsSync(path.join(dir, 'mini-editor-demo.tsx'))).toBe(false)
    })
  })

  it('a second init --demo changes nothing', () => {
    const dir = project({ 'index.html': `<body></body>\n` })
    run(dir, 'init', '--demo')
    const once = snapshot(dir)
    run(dir, 'init', '--demo')
    expect(snapshot(dir)).toEqual(once)
  })
})

// ---------- clean: bezier() meets a string
describe('cleanSource bezier', () => {
  const clean = (src: string) => cleanSource(`import { tune, bezier } from '@qbeka/mini-editor'\n${src}`, 'a.tsx')

  it('a binding used in a template literal becomes a cubic-bezier() string', () => {
    const r = clean("const ease = tune('a', bezier(0.4, 0, 0.2, 1))\nexport const t = `transform 300ms ${ease}`\n")
    expect(r.code).toBe("const ease = 'cubic-bezier(0.4, 0, 0.2, 1)'\nexport const t = `transform 300ms ${ease}`\n")
    expect(r.warnings).toEqual([])
  })

  it('a tune() inside a template literal writes the CSS into the template', () => {
    const r = clean("export const t = `transform 300ms ${tune('a', bezier(0.4, 0, 0.2, 1))}, opacity 1s`\n")
    expect(r.code).toBe('export const t = `transform 300ms cubic-bezier(0.4, 0, 0.2, 1), opacity 1s`\n')
  })

  it('string concatenation, style keys and assignments', () => {
    const r = clean(
      [
        `export const a = 'opacity 1s ' + tune('a', bezier(0.1, 0, 0.2, 1))`,
        `const b = bezier(0.3, 0, 0.2, 1)`,
        `el.style.transitionTimingFunction = b`,
        `export const s = { transition: tune('c', bezier(0.5, 0, 0.2, 1)) }`,
        `export const k = String(tune('d', bezier(0.6, 0, 0.2, 1)))`,
        ``,
      ].join('\n'),
    )
    expect(r.code).toBe(
      [
        `export const a = 'opacity 1s ' + 'cubic-bezier(0.1, 0, 0.2, 1)'`,
        `const b = 'cubic-bezier(0.3, 0, 0.2, 1)'`,
        `el.style.transitionTimingFunction = b`,
        `export const s = { transition: 'cubic-bezier(0.5, 0, 0.2, 1)' }`,
        `export const k = String('cubic-bezier(0.6, 0, 0.2, 1)')`,
        ``,
      ].join('\n'),
    )
  })

  it('stays an array where it is used as one (Motion ease)', () => {
    const r = clean("const ease = tune('a', bezier(0.4, 0, 0.2, 1))\nanimate(el, { x: 1 }, { ease, duration: 0.3 })\nexport const m = { ease: tune('b', bezier(0.1, 0, 0.2, 1)) }\n")
    expect(r.code).toBe("const ease = [0.4, 0, 0.2, 1]\nanimate(el, { x: 1 }, { ease, duration: 0.3 })\nexport const m = { ease: [0.1, 0, 0.2, 1] }\n")
    expect(r.warnings).toEqual([])
  })

  it('used both ways: keeps the array and says so', () => {
    const r = clean("const ease = tune('a', bezier(0.4, 0, 0.2, 1))\nanimate(el, { x: 1 }, { ease })\nexport const t = 'all 1s ' + ease\n")
    expect(r.code).toContain('const ease = [0.4, 0, 0.2, 1]')
    expect(r.warnings[0]).toContain('cubic-bezier(0.4, 0, 0.2, 1)')
  })

  it('takes the quote style from JS strings, not JSX attributes (review r2, defect 13)', () => {
    const src = [
      `import { tune, bezier } from '@qbeka/mini-editor'`,
      `import './App.css'`,
      `export function App() {`,
      `  const ease = tune('button.ease', bezier(0.4, 0, 0.2, 1))`,
      `  return (`,
      `    <div className="a" id="b" role="c" title="d">`,
      `      <button className="counter" type="button" style={{ transition: \`transform 300ms \${ease}\` }} />`,
      `    </div>`,
      `  )`,
      `}`,
      ``,
    ].join('\n')
    const r = cleanSource(src, 'App.tsx')
    expect(r.code).toContain(`const ease = 'cubic-bezier(0.4, 0, 0.2, 1)'`)
    expect(r.code).toContain(`<div className="a" id="b" role="c" title="d">`)
  })

  it('keeps double quotes when the file uses them', () => {
    const r = cleanSource(`import { tune, bezier } from "@qbeka/mini-editor";\nconst e = tune("a", bezier(0.4, 0, 0.2, 1));\nexport const t = "all 1s " + e;\n`, 'a.ts')
    expect(r.code).toBe(`const e = "cubic-bezier(0.4, 0, 0.2, 1)";\nexport const t = "all 1s " + e;\n`)
  })
})

describe('serve --allow-remote', () => {
  it('needs the hosts named', () => {
    const dir = project({ 'index.html': '<!doctype html>' })
    let err: any
    try {
      run(dir, 'serve', '--port', '3016', '--allow-remote')
    } catch (e) {
      err = e
    }
    expect(err?.status).toBe(1)
    expect(String(err?.stderr)).toContain('Name the hosts that may save, for example --allow-remote .trycloudflare.com')
  })
})
