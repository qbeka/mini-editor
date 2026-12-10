// The save strip's one-line peek: token boundaries, folded newlines, one line sized to the room.
import { describe, expect, it } from 'vitest'
import { stripLine } from '../src/overlay/diff'
import { parseNumber } from '../src/overlay/ui'

const text = (l: NonNullable<ReturnType<typeof stripLine>>) => l.pre + l.segs.map((s) => s.text).join('')
const changed = (l: NonNullable<ReturnType<typeof stripLine>>) => l.segs.filter((s) => s.t === 'chg').map((s) => s.text)

const PATH_BEFORE = `  path: tune('carousel.path', path([\n    [7, 3.2, -16],\n    [-1.2, 0.6, -3.5],\n    [-3, 0, 0.5],\n    [-0.5, -0.6, 2.6],\n    [3.2, -0.8, 2.2],\n  ])),`
const PATH_AFTER = `  path: tune('carousel.path', path([\n    [6, 3.4, -15],\n    [-1.2, 0.6, -3.5],\n    [-3, 0, 0.5],\n    [-0.5, -0.6, 2.6, 1.343, -0.177, 0.289],\n    [3.2, -0.8, 2.4],\n  ])),`
const SPRING_BEFORE = `  spring: tune('card.spring', spring({\n    stiffness: 300,\n    damping: 30,\n  })),`
const SPRING_AFTER = `  spring: tune('card.spring', spring({\n    stiffness: 240,\n    damping: 19.5,\n  })),`

/** Every token of the after source, so a cut can be checked against real token edges. */
const edges = (src: string) => {
  const flat = src.replace(/\s+/g, ' ')
  return (s: string) => s.split(/\s*… ?\s*/).filter(Boolean).every((piece) => flat.replace(/\[ \[/g, '[[').replace(/, \]/g, ']').replace(/\( \[/g, '([').replace(/\] \]/g, ']]').includes(piece.trim()))
}

describe('save strip text', () => {
  it('starts a path at a token boundary and folds the newlines', () => {
    const l = stripLine(PATH_BEFORE, PATH_AFTER, 6, 200)!
    expect(l.line).toBe(7)
    expect(l.pre).toBe(`'carousel.path', path([[`)
    const t = text(l)
    expect(t).not.toMatch(/\[ \[|, \]|\( \[|\] \]/)
    expect(t).toContain('[[6, 3.4, -15], [-1.2,')
    expect(t).toContain('[-0.5, -0.6, 2.6, 1.343, -0.177, 0.289], [3.2, -0.8, 2.4]]))')
    expect(t.endsWith(',')).toBe(false)
    expect(changed(l)).toEqual(['6', '3.4', '-15', '1.343', '-0.177', '0.289', '2.4'])
    expect(edges(PATH_AFTER)(t)).toBe(true)
  })

  it('keeps one line within the room, trimming to the changes with context and an ellipsis at a token boundary', () => {
    for (const max of [120, 96, 72, 60, 48, 40, 32]) {
      const l = stripLine(PATH_BEFORE, PATH_AFTER, 6, max)!
      const t = text(l)
      expect(t.length, `max ${max}: ${t}`).toBeLessThanOrEqual(max)
      expect(t).not.toContain('\n')
      expect(t).not.toMatch(/\[ \[|, \]/)
      // never starts or ends inside a token: the first change is always shown whole with its point
      expect(changed(l)[0]).toBe('6')
      expect(l.pre.startsWith(' ')).toBe(false)
      expect(l.pre).toMatch(/^(?:'|path|\[)/)
      expect(edges(PATH_AFTER)(t)).toBe(true)
      expect(t).not.toMatch(/[[({]\s*…$/)
    }
  })

  it('reads a multi-line spring as one call', () => {
    const l = stripLine(SPRING_BEFORE, SPRING_AFTER, 3, 96)!
    expect(l.line).toBe(4)
    expect(text(l)).toBe(`spring({ stiffness: 240, damping: 19.5 }))`)
    expect(changed(l)).toEqual(['240', '19.5'])
    // tight room keeps the key with its value
    const t = text(stripLine(SPRING_BEFORE, SPRING_AFTER, 3, 40)!)
    expect(t.length).toBeLessThanOrEqual(40)
    expect(t).toMatch(/^(?:spring\(\{ )?stiffness: 240, damping: 19\.5/)
  })

  it('keeps the point spacing from before', () => {
    const l = stripLine(`path([[7, 3.2, -16], [1, 1, 1]])`, `path([[7, 3.2, -15], [1, 1, 1]])`, 1)!
    expect(text(l)).toBe('path([[7, 3.2, -15], [1, 1, 1]])')
  })

  it('never starts on the tail of a dotted name or a closing quote', () => {
    const l = stripLine(`  x: tune('a.very.long.identifier.name', 1),`, `  x: tune('a.very.long.identifier.name', 2),`, 1, 40)!
    expect(l.pre).not.toMatch(/^(?:\.|name|')/)
    expect(l.pre === '' || /^(?:'|tune|a\b)/.test(l.pre)).toBe(true)
  })
})

describe('typed numbers', () => {
  it('reads what people type', () => {
    expect(parseNumber('64')).toBe(64)
    expect(parseNumber(' -0.5 ')).toBe(-0.5)
    expect(parseNumber('−3.2')).toBe(-3.2)
    expect(parseNumber('1,5')).toBe(1.5)
    expect(parseNumber('1,200')).toBe(1200)
    expect(parseNumber('.25')).toBe(0.25)
    expect(parseNumber('12px')).toBe(12)
    expect(parseNumber('45°')).toBe(45)
    expect(parseNumber('1e3')).toBe(1000)
    expect(parseNumber('+7')).toBe(7)
    expect(parseNumber('abc')).toBeNaN()
    expect(parseNumber('')).toBeNaN()
  })
})
