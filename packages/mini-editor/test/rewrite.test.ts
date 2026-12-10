import { describe, expect, it } from 'vitest'
import { rewrite, fmtNum } from '../src/server/rewrite'
import { scan, evaluate, unwrap } from '../src/server/ast'
import { toArgs } from '../src/kinds'

// Read back the literal as the runtime would see it, to prove the round trip.
function readBack(code: string, file: string, id: string) {
  const c = scan(code, file).calls.find((c) => c.id === id)!
  const v = unwrap(c.value)
  if (v.type === 'CallExpression') return v.arguments.map(evaluate)
  return evaluate(v)
}

const rw = (code: string, file: string, id: string, kind: any, value: any, saved?: any) => rewrite(code, file, { id, kind, value, saved }).code

describe('numbers', () => {
  it('replaces only the token', () => {
    const src = `import { tune } from '@qbeka/mini-editor'\nconst r = tune('card.radius', 16, { min: 0, max: 40 }) // corner\n`
    expect(rw(src, 'a.ts', 'card.radius', 'number', 24)).toBe(src.replace('16,', '24,'))
  })
  it('keeps leading-zero style per token', () => {
    const src = `const a = tune('a', .25)\nconst b = tune('b', 0.25)\n`
    expect(rw(src, 'a.js', 'a', 'number', 0.5)).toContain(`tune('a', .5)`)
    expect(rw(src, 'a.js', 'b', 'number', 0.5)).toContain(`tune('b', 0.5)`)
  })
  it('handles negatives and trims float noise', () => {
    const src = `tune('x', -1)`
    expect(rw(src, 'a.js', 'x', 'number', 0.1 + 0.2)).toBe(`tune('x', 0.3)`)
    expect(rw(src, 'a.js', 'x', 'number', -2.5)).toBe(`tune('x', -2.5)`)
  })
  it('is idempotent when the value is unchanged', () => {
    const src = `tune('x', Math.PI / 2)`
    expect(rw(src, 'a.js', 'x', 'number', Math.PI / 2)).toBe(src)
  })
  it('replaces a folded expression only when it changed', () => {
    expect(rw(`tune('x', Math.PI / 2)`, 'a.js', 'x', 'number', 1)).toBe(`tune('x', 1)`)
  })
  it('formats numbers', () => {
    expect(fmtNum(1.23456789)).toBe('1.2346')
    expect(fmtNum(-0.00001)).toBe('0')
    expect(fmtNum(0.5, false)).toBe('.5')
    expect(fmtNum(-0.5, false)).toBe('-.5')
  })
})

describe('strings and colours', () => {
  it('keeps the quote style', () => {
    expect(rw(`tune("bg", "#ffffff")`, 'a.ts', 'bg', 'color', '#f4f1ea')).toBe(`tune("bg", "#f4f1ea")`)
    expect(rw(`tune('bg', '#fff')`, 'a.ts', 'bg', 'color', 'oklch(0.7 0.1 30)')).toBe(`tune('bg', 'oklch(0.7 0.1 30)')`)
    expect(rw('tune(`bg`, `#fff`)', 'a.ts', 'bg', 'color', '#000')).toBe('tune(`bg`, `#000`)')
  })
  it('escapes quotes', () => {
    expect(rw(`tune('s', 'a')`, 'a.ts', 's', 'string', `it's`)).toBe(`tune('s', 'it\\'s')`)
  })
})

describe('helpers', () => {
  it('spring: only changed keys, mass not added at default', () => {
    const src = `const s = tune('card.spring', spring({ stiffness: 300, damping: 30 }))`
    const out = rw(src, 'a.ts', 'card.spring', 'spring', { type: 'spring', stiffness: 420, damping: 30, mass: 1 })
    expect(out).toBe(`const s = tune('card.spring', spring({ stiffness: 420, damping: 30 }))`)
  })
  it('spring: adds mass when it moves off the default', () => {
    const src = `tune('s', spring({ stiffness: 300, damping: 30 }))`
    expect(rw(src, 'a.ts', 's', 'spring', { type: 'spring', stiffness: 300, damping: 30, mass: 1.5 })).toBe(`tune('s', spring({ stiffness: 300, damping: 30, mass: 1.5 }))`)
  })
  it('spring: multi-line object keeps layout and comments', () => {
    const src = [
      `const s = tune('s', spring({`,
      `  stiffness: 300, // snappy`,
      `  /* keep me */ damping: 30,`,
      `}))`,
    ].join('\n')
    const out = rw(src, 'a.ts', 's', 'spring', { type: 'spring', stiffness: 180, damping: 18, mass: 2 })
    expect(out).toBe([
      `const s = tune('s', spring({`,
      `  stiffness: 180, // snappy`,
      `  /* keep me */ damping: 18,`,
      `  mass: 2,`,
      `}))`,
    ].join('\n'))
  })
  it('bezier: four tokens', () => {
    const src = `const e = tune('hero.ease', bezier(.2, .8, .2, 1))`
    expect(rw(src, 'a.ts', 'hero.ease', 'bezier', [0.16, 1, 0.3, 1])).toBe(`const e = tune('hero.ease', bezier(.16, 1, .3, 1))`)
  })
  it('aliased imports', () => {
    const src = `import { tune as t, bezier as bz } from '@qbeka/mini-editor'\nt('e', bz(0, 0, 1, 1))`
    expect(rw(src, 'a.ts', 'e', 'bezier', [0.4, 0, 0.2, 1])).toContain(`t('e', bz(0.4, 0, 0.2, 1))`)
  })
  it('uniforms map', () => {
    const src = `const u = tune('fx', uniforms({ uAmount: 0.4, uTint: [1, 0.5, 0.2] }))`
    const out = rw(src, 'a.ts', 'fx', 'uniforms', { uAmount: { value: 0.7 }, uTint: { value: [1, 0.5, 0.25] } })
    expect(out).toBe(`const u = tune('fx', uniforms({ uAmount: 0.7, uTint: [1, 0.5, 0.25] }))`)
  })
  it('transform and camera objects', () => {
    const src = `tune('box', transform({ position: [0, 1, 0] }))`
    const out = rw(src, 'a.ts', 'box', 'transform', { position: [0, 1.5, 0], rotation: [0, 0, 0], scale: [1, 1, 1] })
    expect(out).toBe(`tune('box', transform({ position: [0, 1.5, 0] }))`)
    // a changed key the call left out is added; a written default stays written
    expect(rw(src, 'a.ts', 'box', 'transform', { position: [0, 1, 0], rotation: [0, 0.5, 0], scale: [1, 1, 1] })).toBe(`tune('box', transform({ position: [0, 1, 0], rotation: [0, 0.5, 0] }))`)
    const full = `tune('box', transform({ position: [0, 1, 0], scale: [1, 1, 1] }))`
    expect(rw(full, 'a.ts', 'box', 'transform', { position: [2, 1, 0], rotation: [0, 0, 0], scale: [1, 1, 1] })).toBe(`tune('box', transform({ position: [2, 1, 0], scale: [1, 1, 1] }))`)
    expect(rw(`tune('cam', camera({ fov: 40 }))`, 'a.ts', 'cam', 'camera', { position: [0, 0, 5], target: [0, 0, 0], fov: 35 })).toBe(`tune('cam', camera({ fov: 35 }))`)
  })
})

describe('arrays and paths', () => {
  const multi = [
    `export const p = tune('carousel.path', path([`,
    `  [0, 0, 0],   // start`,
    `  [2, 1, -1],`,
    `  [4, 0, -3],`,
    `]))`,
  ].join('\n')

  it('moves one point and leaves comments and alignment alone', () => {
    const out = rw(multi, 'a.ts', 'carousel.path', 'path', [[0, 0, 0], [2.5, 1.25, -1], [4, 0, -3]])
    expect(out).toBe(multi.replace('[2, 1, -1]', '[2.5, 1.25, -1]'))
  })
  it('adds points in the same layout, after the trailing comma', () => {
    const out = rw(multi, 'a.ts', 'carousel.path', 'path', [[0, 0, 0], [2, 1, -1], [4, 0, -3], [6, 1, -4]])
    expect(out).toBe(multi.replace('[4, 0, -3],', '[4, 0, -3],\n  [6, 1, -4],'))
  })
  it('removes points', () => {
    const out = rw(multi, 'a.ts', 'carousel.path', 'path', [[0, 0, 0], [2, 1, -1]])
    expect(out).toBe([`export const p = tune('carousel.path', path([`, `  [0, 0, 0],   // start`, `  [2, 1, -1],`, `]))`].join('\n'))
  })
  it('inline raw array path', () => {
    const src = `tune('p', [[0, 0], [1, 1]])`
    expect(rw(src, 'a.js', 'p', 'path', [[0, 0], [1, 1], [2, 0]])).toBe(`tune('p', [[0, 0], [1, 1], [2, 0]])`)
  })
  it('vec3 raw', () => {
    expect(rw(`tune('v', [1,2,3])`, 'a.js', 'v', 'vec3', [1, 2, 4])).toBe(`tune('v', [1,2,4])`)
  })
  it('keeps unknown expressions that did not change', () => {
    const src = `tune('v', [OFFSET, 2, 3] as const)`
    expect(rw(src, 'a.ts', 'v', 'vec3', [10, 2, 5], [10, 2, 3])).toBe(`tune('v', [OFFSET, 2, 5] as const)`)
  })
})

describe('files', () => {
  it('JSX component', () => {
    const src = [
      `import { tune, spring } from '@qbeka/mini-editor'`,
      `export function Card() {`,
      `  const s = tune('card.spring', spring({ stiffness: 300, damping: 30 }))`,
      `  return <motion.div transition={s} style={{ borderRadius: tune('card.radius', 12) }} />`,
      `}`,
    ].join('\n')
    const out = rw(src, 'Card.tsx', 'card.radius', 'number', 20)
    expect(out).toBe(src.replace('12)', '20)'))
  })
  it('TS generics in a .ts file', () => {
    const src = `const id = <T,>(x: T) => x\nconst n = tune<number>('n', 1)\n`
    expect(rw(src, 'a.ts', 'n', 'number', 2)).toBe(src.replace(`'n', 1`, `'n', 2`))
  })
  it('inline <script type="module"> in HTML', () => {
    const src = [
      `<!doctype html><html><body>`,
      `<script type="importmap">{"imports":{"@qbeka/mini-editor":"./mini-editor.js"}}</script>`,
      `<script type="module">`,
      `  import { tune, bezier } from '@qbeka/mini-editor'`,
      `  const ease = tune('hero.ease', bezier(0.2, 0.8, 0.2, 1))`,
      `</script>`,
      `</body></html>`,
    ].join('\n')
    const out = rw(src, 'index.html', 'hero.ease', 'bezier', [0.3, 0.9, 0.1, 1])
    expect(out).toBe(src.replace('bezier(0.2, 0.8, 0.2, 1)', 'bezier(0.3, 0.9, 0.1, 1)'))
  })
  it('rejects duplicate ids in a file', () => {
    expect(() => rw(`tune('a', 1); tune('a', 2)`, 'a.js', 'a', 'number', 3)).toThrow(/2 times/)
  })
  it('round-trips many random edits', () => {
    const src = `const p = tune('p', path([[0, 0, 0], [1, 2, 3], [-1, .5, 2]]))`
    let code = src
    let saved: any = [[0, 0, 0], [1, 2, 3], [-1, 0.5, 2]]
    for (let i = 0; i < 50; i++) {
      const n = 2 + (i % 4)
      const next = Array.from({ length: n }, (_, j) => [((i * 7 + j * 3) % 11) / 4 - 1, ((i * 5 + j) % 9) / 3, -((i + j * 2) % 5) / 2])
      code = rewrite(code, 'a.ts', { id: 'p', kind: 'path', value: next, saved }).code
      expect(readBack(code, 'a.ts', 'p')[0]).toEqual(next.map((p) => p.map((v) => Number(fmtNum(v)))))
      saved = next
    }
    expect(code.startsWith(`const p = tune('p', path([`)).toBe(true)
  })
  it('toArgs drops helper defaults', () => {
    expect(toArgs('spring', { type: 'spring', stiffness: 1, damping: 2, mass: 1 })).toEqual([{ stiffness: 1, damping: 2 }])
  })
})
