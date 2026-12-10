import { describe, expect, it } from 'vitest'
import { devTransform, strip } from '../src/server/transform'
import { Store } from '../src/store'
import { kindOf } from '../src/kinds'
import { bezier, path, spring, uniforms, samplePath } from '../src/values'

describe('strip (production)', () => {
  it('replaces tune() with its literal and drops the import', () => {
    const src = `import { tune, spring } from '@qbeka/mini-editor'\nconst s = tune('card.spring', spring({ stiffness: 300 }), { label: 'x' })\nconst r = tune('r', 12)\n`
    const out = strip(src, 'a.ts')!.code
    expect(out).toBe(`import { spring } from '@qbeka/mini-editor'\nconst s = (spring({ stiffness: 300 }))\nconst r = (12)\n`)
  })
  it('removes the whole import when only tune was imported', () => {
    const out = strip(`import { tune } from '@qbeka/mini-editor'\nexport const a = tune('a', [1, 2])\n`, 'a.js')!.code
    expect(out).toBe(`export const a = ([1, 2])\n`)
  })
  it('handles aliases and JSX', () => {
    const src = `import { tune as t } from '@qbeka/mini-editor'\nexport const C = () => <div style={{ opacity: t('o', 0.5) }} />\n`
    expect(strip(src, 'a.tsx')!.code).toBe(`export const C = () => <div style={{ opacity: (0.5) }} />\n`)
  })
  it('leaves files without tune alone', () => {
    expect(strip(`export const a = 1`, 'a.ts')).toBeNull()
  })
})

describe('devTransform', () => {
  const o = { root: '/p', react: true }
  it('adds the call site and turns component-level calls into a hook', () => {
    const src = `import { tune } from '@qbeka/mini-editor'\nexport function Card() {\n  const r = tune('card.r', 4)\n  return null\n}\n`
    const out = devTransform(src, '/p/src/Card.tsx', o)!.code
    expect(out).toContain(`import "@qbeka/mini-editor";\nimport { useTune as __useTune } from "@qbeka/mini-editor/react";`)
    expect(out).toContain(`__useTune('card.r', 4, undefined, "src/Card.tsx:3")`)
  })
  it('keeps plain tune in module scope, callbacks and conditionals', () => {
    const src = [
      `const a = tune('a', 1)`,
      `export function Card({ on }) {`,
      `  const b = on ? tune('b', 2) : 0`,
      `  const f = () => tune('c', 3)`,
      `  return null`,
      `}`,
    ].join('\n')
    const out = devTransform(src, '/p/x.jsx', o)!.code
    expect(out).not.toContain('__useTune')
    expect(out).toContain(`tune('a', 1, undefined, "x.jsx:1")`)
    expect(out).toContain(`tune('c', 3, undefined, "x.jsx:4")`)
  })
  it('hooks: memo/forwardRef components and use* hooks', () => {
    const src = `const Card = memo(() => { const r = tune('r', 1); return r })\nfunction useThing() { return tune('t', 2) }\n`
    const out = devTransform(src, '/p/a.tsx', o)!.code
    expect(out.match(/__useTune\(/g)!.length).toBe(2)
  })
  it('keeps "use client" first and injects the endpoint', () => {
    const src = `'use client'\nimport { tune } from '@qbeka/mini-editor'\nexport function A() { return tune('a', 1) }\n`
    const out = devTransform(src, '/p/a.tsx', { ...o, endpoint: 'http://localhost:5199/__mini-editor' })!.code
    expect(out.startsWith(`'use client'\n`)).toBe(true)
    expect(out).toContain('globalThis.__MINI_EDITOR_ENDPOINT__ ??= "http://localhost:5199/__mini-editor"')
  })
  it('produces a source map', () => {
    const out = devTransform(`function A() { return tune('a', 1) }`, '/p/a.tsx', o)!
    expect(out.map.mappings.length).toBeGreaterThan(0)
  })
})

describe('store', () => {
  it('coalesces a drag into one history step, undo and redo', () => {
    const s = new Store()
    s.read('r', 4)
    s.begin('r')
    for (let i = 5; i <= 20; i++) s.set('r', i)
    s.end()
    expect(s.past.length).toBe(1)
    s.undo()
    expect(s.entries.get('r')!.value).toBe(4)
    s.redo()
    expect(s.entries.get('r')!.value).toBe(20)
  })
  it('mutates objects in place and hands React a fresh snapshot', () => {
    const s = new Store()
    const p = path([[0, 0], [1, 1]])
    const e = s.read('p', p)
    s.set('p', [[0, 0], [2, 2], [3, 1]])
    expect(e.value).toBe(p)
    expect(p.length).toBe(3)
    expect(e.snapshot).not.toBe(p)
    expect(e.snapshot).toEqual([[0, 0], [2, 2], [3, 1]])
  })
  it('A/B: capture, flip, flip back', () => {
    const s = new Store()
    s.read('a', 1)
    s.capture()
    expect(s.showing).toBe('B')
    s.set('a', 2)
    s.flip()
    expect(s.showing).toBe('A')
    expect(s.entries.get('a')!.value).toBe(1)
    s.flip()
    expect(s.entries.get('a')!.value).toBe(2)
    expect(s.otherDirty()).toEqual([]) // A still matches the file
  })
  it('adopts a literal changed in code (HMR) only when there are no unsaved edits', () => {
    const s = new Store()
    s.read('a', 1)
    s.read('a', 5) // hand edit in the file
    expect(s.entries.get('a')!.value).toBe(5)
    s.set('a', 7) // unsaved edit
    s.read('a', 9) // file changed again
    expect(s.entries.get('a')!.value).toBe(7)
    expect(s.entries.get('a')!.saved).toBe(9)
  })
  it('uniforms keep their identity', () => {
    const s = new Store()
    const u = uniforms({ uA: 0.4 })
    const e = s.read('u', u)
    s.set('u', { uA: { value: 0.9 } })
    expect(e.snapshot).toBe(u)
    expect(u.uA.value).toBe(0.9)
  })
})

describe('kinds and helpers', () => {
  it('infers kinds', () => {
    expect(kindOf(1)).toBe('number')
    expect(kindOf('#fff')).toBe('color')
    expect(kindOf('oklch(0.7 0.1 30)')).toBe('color')
    expect(kindOf('linear-gradient(red, blue)')).toBe('gradient')
    expect(kindOf('hello')).toBe('string')
    expect(kindOf([1, 2])).toBe('vec2')
    expect(kindOf([1, 2, 3])).toBe('vec3')
    expect(kindOf([[0, 0], [1, 1]])).toBe('path')
    expect(kindOf(spring())).toBe('spring')
    expect(kindOf(bezier(0, 0, 1, 1))).toBe('bezier')
  })
  it('bezier is an array and a CSS string', () => {
    const b = bezier(0.2, 0.8, 0.2, 1)
    expect([...b]).toEqual([0.2, 0.8, 0.2, 1])
    expect(`${b}`).toBe('cubic-bezier(0.2, 0.8, 0.2, 1)')
  })
  it('samplePath passes through its points', () => {
    const p = path([[0, 0, 0], [1, 2, 0], [3, 0, 1]])
    expect(samplePath(p, 0).point).toEqual([0, 0, 0])
    expect(samplePath(p, 0.5).point.map((v) => +v.toFixed(6))).toEqual([1, 2, 0])
    expect(samplePath(p, 1).point.map((v) => +v.toFixed(6))).toEqual([3, 0, 1])
  })
})

describe('start() files', () => {
  it('tell the page where the sidecar is even without tune() calls', () => {
    const src = `import { start } from '@qbeka/mini-editor'\nstart()\n`
    const out = devTransform(src, '/p/instrumentation-client.ts', { root: '/p', endpoint: 'http://localhost:5199/__mini-editor' })!.code
    expect(out).toContain('globalThis.__MINI_EDITOR_ENDPOINT__ ??= "http://localhost:5199/__mini-editor"')
    expect(devTransform(src, '/p/instrumentation-client.ts', { root: '/p' })).toBeNull()
  })
})

describe('source tags for Pick', () => {
  const o = { root: '/p', react: true }
  it('tags DOM elements in JSX with file:line:col, and nothing else', () => {
    const src = `export function Card() {\n  return (\n    <div className="card">\n      <Title />\n      <mesh position={[0, 1, 0]} />\n      <svg><path d="M0 0" /></svg>\n    </div>\n  )\n}\n`
    const out = devTransform(src, '/p/src/Card.tsx', o)!.code
    expect(out).toContain(`<div data-me-src="src/Card.tsx:3:5" className="card">`)
    expect(out).toContain(`<svg data-me-src="src/Card.tsx:6:7"><path data-me-src="src/Card.tsx:6:12" d="M0 0" />`)
    expect(out).toContain('<Title />')
    expect(out).toContain('<mesh position')
  })
  it('leaves R3F lines and paths alone in a scene file', () => {
    const src = `import { Canvas } from '@react-three/fiber'\nexport const A = () => <div><Canvas><line /><path /></Canvas></div>\n`
    const out = devTransform(src, '/p/a.tsx', o)!.code
    expect(out).toContain('<line /><path />')
    expect(out).toContain('<div data-me-src')
  })
  it('leaves plain .ts files, React Native and files without JSX alone', () => {
    expect(devTransform(`export const a = 1 < 2`, '/p/a.ts', o)).toBeNull()
    expect(devTransform(`export const A = () => <div />`, '/p/a.tsx', { ...o, tags: false })).toBeNull()
    expect(devTransform(`export const A = () => null`, '/p/a.tsx', o)).toBeNull()
  })
  it('tags and hooks together in one file', () => {
    const src = `import { tune } from '@qbeka/mini-editor'\nexport function A() {\n  const r = tune('a.r', 4)\n  return <div style={{ borderRadius: r }} />\n}\n`
    const out = devTransform(src, '/p/a.tsx', o)!.code
    expect(out).toContain(`<div data-me-src="a.tsx:4:10" style`)
    expect(out).toContain(`__useTune('a.r', 4, undefined, "a.tsx:3")`)
  })
})
