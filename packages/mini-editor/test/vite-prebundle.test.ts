// Which entries the Vite plugin asks Vite to prebundle. Installed: all the entries the dev transform imports,
// so the first load never re-optimizes. Linked from a workspace: none, so rebuilds are picked up.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { miniEditor, prebundle } from '../src/vite'

function app(deps: Record<string, string>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-editor-vite-'))
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ dependencies: deps }))
  const pkg = path.join(dir, 'node_modules/@qbeka/mini-editor')
  fs.mkdirSync(pkg, { recursive: true })
  fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: '@qbeka/mini-editor', exports: { './package.json': './package.json' } }))
  return dir
}

describe('prebundle', () => {
  it('installed in a React app: the runtime and the hook', () => {
    expect(prebundle(app({ react: '19', '@qbeka/mini-editor': '0.1.0' }))).toEqual(['@qbeka/mini-editor', '@qbeka/mini-editor/react'])
  })

  it('with three or R3F: the r3f entry and the three Line2 files it imports', () => {
    expect(prebundle(app({ react: '19', three: '0.187', '@react-three/fiber': '9' }))).toEqual([
      '@qbeka/mini-editor',
      '@qbeka/mini-editor/react',
      '@qbeka/mini-editor/r3f',
      'three/examples/jsm/lines/Line2.js',
      'three/examples/jsm/lines/LineMaterial.js',
      'three/examples/jsm/lines/LineGeometry.js',
    ])
  })

  it('without React: only the runtime (the hook would fail to resolve react)', () => {
    expect(prebundle(app({}))).toEqual(['@qbeka/mini-editor'])
  })

  it('linked from the workspace: nothing', () => {
    const example = path.resolve(__dirname, '../../../examples/vite-react')
    expect(fs.existsSync(path.join(example, 'node_modules/@qbeka/mini-editor'))).toBe(true)
    expect(prebundle(example)).toEqual([])
  })

  it('not installed: nothing', () => {
    expect(prebundle(fs.mkdtempSync(path.join(os.tmpdir(), 'mini-editor-vite-')))).toEqual([])
  })

  it('the plugin adds optimizeDeps.include in dev only', () => {
    const root = app({ react: '19' })
    const p = miniEditor() as any
    expect(p.config({ root }, { command: 'serve', mode: 'development' })).toEqual({ optimizeDeps: { include: ['@qbeka/mini-editor', '@qbeka/mini-editor/react'] } })
    expect(p.config({ root }, { command: 'build', mode: 'production' })).toBeUndefined()
  })
})
