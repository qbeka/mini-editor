// Pick mode helpers that read computed styles into rows.
import { describe, expect, it } from 'vitest'
import { hexColor, parseEase, splitTop } from '../src/overlay/pick'
import { Store } from '../src/store'

describe('pick', () => {
  it('reads computed colours as hex, keeps other colour spaces', () => {
    expect(hexColor('rgb(20, 20, 20)')).toBe('#141414')
    expect(hexColor('rgba(255, 0, 0, 0.5)')).toBe('#ff000080')
    expect(hexColor('rgb(255 0 0 / 50%)')).toBe('#ff000080')
    expect(hexColor('oklch(0.7 0.1 30)')).toBe('oklch(0.7 0.1 30)')
  })

  it('reads easing keywords and cubic-bezier()', () => {
    expect(parseEase('ease-out')).toEqual([0, 0, 0.58, 1])
    expect(parseEase('cubic-bezier(0.16, 1, 0.3, 1)')).toEqual([0.16, 1, 0.3, 1])
    expect(parseEase('steps(4)')).toBeNull()
  })

  it('splits transition lists at the top level only', () => {
    expect(splitTop('cubic-bezier(0, 0, 1, 1), ease')).toEqual(['cubic-bezier(0, 0, 1, 1)', 'ease'])
  })

  it('remove() forgets entries and their history', () => {
    const s = new Store()
    s.read('a.x', 1)
    s.read('b.y', 2)
    s.set('a.x', 3)
    s.set('b.y', 4)
    s.select('a.x')
    s.remove(['a.x'])
    expect(s.order).toEqual(['b.y'])
    expect(s.past.map((h) => h.id)).toEqual(['b.y'])
    expect(s.selected).toBeNull()
  })
})
