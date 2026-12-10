#!/usr/bin/env node
// mini-editor CLI: init, serve, clean (alias eject).
import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { listFiles } from '../server/handler'
import { cleanSource } from './clean'
import { demoNext, demoPlain, demoVite, removeDemo } from './demo'
import { serve } from './serve'
import { detect, METRO_FILES, NEXT_FILES, removeAgents, unwireNextBoot, unwireVite, unwrapConfig, wireMetro, wireNext, wireNextBoot, wireVite, writeAgents, type Change, type Project } from './stack'

const dist = path.dirname(fileURLToPath(import.meta.url))
const pkgRoot = path.join(dist, '..')
const args = process.argv.slice(2)
const flag = (n: string) => args.includes(`--${n}`)
const opt = (n: string) => {
  const i = args.indexOf(`--${n}`)
  return i >= 0 ? args[i + 1] : undefined
}
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--') && ['port', 'cwd', 'allow-remote'].includes(args[i - 1].slice(2))))
const cmd = positional[0]
const cwd = path.resolve(opt('cwd') ?? process.cwd())
const log = (s: string) => console.log(s)
const rel = (f: string) => path.relative(cwd, f) || f

const STACK_NAMES = { next: 'Next.js', vite: 'Vite', expo: 'Expo / React Native', plain: 'plain HTML' }

function install(p: Project, remove = false) {
  if (flag('no-install') || !p.pkg) return
  // installed already (from npm or a local tarball): adding it again would ask the registry
  const has = '@qbeka/mini-editor' in { ...p.pkg.dependencies, ...p.pkg.devDependencies }
  if (!remove && has) return
  if (remove && !has) return
  const verb = { pnpm: remove ? 'remove' : 'add -D', yarn: remove ? 'remove' : 'add -D', bun: remove ? 'remove' : 'add -d', npm: remove ? 'uninstall' : 'install -D' }[p.pm]
  const c = `${p.pm} ${verb} @qbeka/mini-editor`
  log(`  ${c}`)
  execSync(c, { cwd: p.root, stdio: 'inherit' })
}

function agentsBody(p: Project) {
  const base = fs.readFileSync(path.join(pkgRoot, 'AGENTS.md'), 'utf8').replace(/^# mini-editor\n/, '')
  const extra = [`Stack: ${STACK_NAMES[p.stack]}${p.r3f ? ' with React Three Fiber' : ''}.`]
  if (p.stack === 'plain') extra.push('Run `npx mini-editor serve` and open the printed URL; `@qbeka/mini-editor` resolves through the import map.')
  return `## mini-editor\n\n${extra.join(' ')}\n${base.replace(/^## /gm, '### ')}`
}

function wirePlain(root: string): Change[] {
  const changes: Change[] = []
  const stub = path.join(root, 'mini-editor.js')
  fs.copyFileSync(path.join(dist, 'standalone.js'), stub)
  changes.push({ file: stub, note: 'production stub (tune() returns the literal)' })
  for (const f of fs.readdirSync(root).filter((f) => f.endsWith('.html'))) {
    const file = path.join(root, f)
    let s = fs.readFileSync(file, 'utf8')
    if (!/<script[^>]*type=["']module["']/.test(s) || s.includes('"@qbeka/mini-editor"')) continue
    const map = `<script type="importmap">{ "imports": { "@qbeka/mini-editor": "./mini-editor.js" } }</script>`
    if (/<script\s+type=["']importmap["']\s*>/.test(s)) {
      s = s.replace(/<script\s+type=["']importmap["']\s*>([\s\S]*?)<\/script>/, (m, json) => {
        const j = JSON.parse(json)
        j.imports = { ...j.imports, '@qbeka/mini-editor': './mini-editor.js' }
        return `<script type="importmap">${JSON.stringify(j)}</script>`
      })
    } else s = s.replace(/([ \t]*)<script[^>]*type=["']module["']/, (m, ind) => `${ind}${map}\n${m}`)
    fs.writeFileSync(file, s)
    changes.push({ file, note: 'import map for "@qbeka/mini-editor"' })
  }
  return changes
}

async function init() {
  const p = detect(cwd)
  log(`mini-editor: ${STACK_NAMES[p.stack]}${p.r3f ? ' + R3F' : ''}`)
  if (flag('dry')) return
  install(p)
  const changes: Change[] = []
  const notes: string[] = []
  const demo = (r: { changes: Change[]; note?: string }) => (changes.push(...r.changes), r.note && notes.push(r.note))
  if (p.stack === 'vite') changes.push(wireVite(cwd))
  if (p.stack === 'next') changes.push(wireNext(cwd), wireNextBoot(cwd))
  if (p.stack === 'expo') changes.push(wireMetro(cwd))
  if (flag('demo')) {
    if (p.stack === 'vite') demo(demoVite(cwd))
    if (p.stack === 'next') demo(demoNext(cwd))
    // before wirePlain, so the page gets its import map even if it had no module script
    if (p.stack === 'plain') demo(demoPlain(cwd))
    if (p.stack === 'expo') notes.push('--demo is not available for Expo yet. Wrap a style value in tune() in App.tsx.')
  }
  if (p.stack === 'plain') changes.push(...wirePlain(cwd))
  changes.push(writeAgents(cwd, agentsBody(p)))
  for (const c of changes) log(`  ${rel(c.file)}  ${c.note}`)
  for (const n of notes) log(`  ${n}`)
  if (p.r3f) log('  Render <TuneGizmos /> from "@qbeka/mini-editor/r3f" inside your <Canvas> for in-scene gizmos.')
  log(p.stack === 'plain' ? '\nRun: npx mini-editor serve' : p.stack === 'expo' ? '\nStart Expo. On web press Alt+T, for a simulator or phone open http://localhost:5199 on this machine.' : '\nStart your dev server and press Alt+T.')
}

function clean() {
  const p = detect(cwd)
  const dry = flag('dry')
  let files = 0, calls = 0
  const warnings: string[] = []
  const kept = new Set<string>()
  if (!dry) for (const c of removeDemo(cwd, listFiles(cwd))) log(`  ${rel(c.file)}  ${c.note}`)
  for (const f of listFiles(cwd)) {
    if (dry && /^mini-editor-demo\.[jt]sx?$/.test(path.basename(f))) continue
    if (path.basename(f) === 'mini-editor.js') continue
    const code = fs.readFileSync(f, 'utf8')
    if (!code.includes('@qbeka/mini-editor') && !/\btune\s*\(/.test(code)) continue
    const r = cleanSource(code, f)
    if (!r.changed) continue
    files++
    calls += r.calls
    warnings.push(...r.warnings.map((w) => w.replace(f, rel(f))))
    r.kept.forEach((k) => kept.add(`${k} (${rel(f)})`))
    if (!dry) fs.writeFileSync(f, r.code)
    log(`  ${rel(f)}  ${r.calls} tune() inlined`)
  }
  if (!dry) {
    const config = [unwireVite(cwd), unwrapConfig(cwd, NEXT_FILES, '@qbeka/mini-editor/next'), unwireNextBoot(cwd), unwrapConfig(cwd, METRO_FILES, '@qbeka/mini-editor/metro'), removeAgents(cwd)]
    for (const c of config) if (c) log(`  ${rel(c.file)}  ${c.note}`)
    const stub = path.join(cwd, 'mini-editor.js')
    if (fs.existsSync(stub)) {
      fs.unlinkSync(stub)
      log('  mini-editor.js  removed')
    }
    if (kept.size) log(`  kept the dependency: ${[...kept].join(', ')} still import from @qbeka/mini-editor`)
    else install(p, true)
  }
  for (const w of warnings) log(`  note: ${w}`)
  log(`${dry ? 'Would clean' : 'Cleaned'} ${calls} tune() in ${files} file${files === 1 ? '' : 's'}.`)
}

async function main() {
  if (cmd === 'init') return init()
  if (cmd === 'serve') {
    const dir = path.resolve(cwd, positional[1] ?? '.')
    const asked = opt('port')
    const remote = opt('allow-remote')
    if (flag('allow-remote') && (!remote || remote.startsWith('--'))) throw new Error('Name the hosts that may save, for example --allow-remote .trycloudflare.com (or * for any host).')
    const allowRemote = remote === undefined ? undefined : remote === '*' ? true : remote.split(',').map((h) => h.trim()).filter(Boolean)
    const server = await serve(dir, Number(asked ?? 5182), { strictPort: asked !== undefined, allowRemote })
    const port = (server.address() as { port: number }).port
    log(`mini-editor serving ${rel(dir) || '.'} on http://localhost:${port}`)
    return
  }
  if (cmd === 'clean' || cmd === 'eject') return clean()
  log(`mini-editor

  init            detect the stack, install, wire the dev server, add AGENTS.md
                  --demo adds a badge with three tunables to your app
  serve [dir]     serve plain HTML with the editor (--port 5182)
                  --allow-remote <hosts> lets these hosts save too, e.g. .trycloudflare.com
  clean           inline every tune() literal and remove mini-editor (alias: eject, --dry)`)
}

main().catch((e) => {
  console.error(`mini-editor: ${e.message}`)
  process.exit(1)
})
