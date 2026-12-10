// Paths with tangent handles: sampling, defaults that match Catmull-Rom, and source rewrites.
import { describe, expect, it } from 'vitest'
import { anchorOf, dimOf, handleOf, handleSigns, path, pathHandles, samplePath } from '../src/values'
import { rewrite } from '../src/server/rewrite'

const round = (v: number[]) => v.map((x) => +x.toFixed(6))

describe('path anchors and handles', () => {
  it('reads dimension, anchor and handle from 2, 3, 4 and 6 numbers', () => {
    expect(dimOf([1, 2])).toBe(2)
    expect(dimOf([1, 2, 3])).toBe(3)
    expect(dimOf([1, 2, 3, 4])).toBe(2)
    expect(dimOf([1, 2, 3, 4, 5, 6])).toBe(3)
    expect(anchorOf([1, 2, 3, 4, 5, 6])).toEqual([1, 2, 3])
    expect(handleOf([1, 2, 3, 4, 5, 6])).toEqual([4, 5, 6])
    expect(handleOf([1, 2, 3])).toBeNull()
  })

  it('automatic handles are a third of the Catmull-Rom tangent', () => {
    const p = path([[0, 0, 0], [3, 3, 0], [6, 0, 0]])
    expect(pathHandles(p).map(round)).toEqual([[1, 1, 0], [1, 0, 0], [1, -1, 0]])
  })

  it('passes through every anchor, with or without handles', () => {
    const p = path([[0, 0], [10, 0, 0, 8], [20, 0]])
    expect(round(samplePath(p, 0).point)).toEqual([0, 0, 0])
    expect(round(samplePath(p, 0.5).point)).toEqual([10, 0, 0])
    expect(round(samplePath(p, 1).point)).toEqual([20, 0, 0])
  })

  it('an explicit handle sets the tangent at its anchor', () => {
    const p = path([[0, 0], [10, 0, 0, 8], [20, 0]])
    expect(round(samplePath(p, 0.5).tangent)).toEqual([0, 1, 0])
    // and bends the curve toward it: the first segment dips below the axis before rising into the handle
    expect(samplePath(p, 0.4).point[1]).toBeLessThan(0)
  })

  it('closed paths wrap, including handles', () => {
    const p = path([[0, 0, 0], [1, 0, 0, 0, 0, 1], [1, 1, 0], [0, 1, 0]], { closed: true })
    expect(round(samplePath(p, 0).point)).toEqual(round(samplePath(p, 1).point))
    expect(round(samplePath(p, 0.25).tangent)).toEqual([0, 0, 1])
  })
})

describe('saving a handle into source', () => {
  it('grows one point from [x, y, z] to [x, y, z, hx, hy, hz] and keeps the rest', () => {
    const code = [
      `const p = tune('carousel.path', path([`,
      `  [7, 3.2, -16],`,
      `  [3.2, 1.8, -8.5],`,
      `  [-1.2, 0.6, -3.5],`,
      `]))`,
      ``,
    ].join('\n')
    const value = [[7, 3.2, -16], [3.2, 1.8, -8.5, 1.5, 0, -0.75], [-1.2, 0.6, -3.5]]
    const out = rewrite(code, 'a.ts', { id: 'carousel.path', kind: 'path', value, saved: [[7, 3.2, -16], [3.2, 1.8, -8.5], [-1.2, 0.6, -3.5]] })
    expect(out.code).toBe(code.replace('[3.2, 1.8, -8.5]', '[3.2, 1.8, -8.5, 1.5, 0, -0.75]'))
  })

  it('removing a handle shrinks the point back', () => {
    const code = `tune('r', path([[0, 0], [10, 0, 0, 8], [20, 0]]))\n`
    const out = rewrite(code, 'a.ts', { id: 'r', kind: 'path', value: [[0, 0], [10, 0], [20, 0]], saved: [[0, 0], [10, 0, 0, 8], [20, 0]] })
    expect(out.code).toBe(`tune('r', path([[0, 0], [10, 0], [20, 0]]))\n`)
  })

  it('an open path shows only the handle that shapes a segment at each end', () => {
    expect(handleSigns(0, 4, false)).toEqual([1])
    expect(handleSigns(3, 4, false)).toEqual([-1])
    expect(handleSigns(1, 4, false)).toEqual([1, -1])
    expect(handleSigns(0, 4, true)).toEqual([1, -1])
  })
})
