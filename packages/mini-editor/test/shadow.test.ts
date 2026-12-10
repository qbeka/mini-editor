// box-shadow strings: parse into layers, format back, and infer the shadow kind.
import { describe, expect, it } from 'vitest'
import { formatShadow, isShadowString, parseShadow } from '../src/shadow'
import { kindOf } from '../src/kinds'

describe('shadow', () => {
  it('reads layers with the colour before or after, inset, and commas inside colours', () => {
    expect(parseShadow('rgba(0, 0, 0, 0.12) 0px 8px 30px 0px, inset 0 1px 0 #fff')).toEqual([
      { inset: false, x: 0, y: 8, blur: 30, spread: 0, color: 'rgba(0, 0, 0, 0.12)' },
      { inset: true, x: 0, y: 1, blur: 0, spread: 0, color: '#fff' },
    ])
    expect(parseShadow('0 0 0 1px oklch(0.5 0.1 30 / 0.2)')![0]).toMatchObject({ spread: 1, color: 'oklch(0.5 0.1 30 / 0.2)' })
    expect(parseShadow('2px 2px')![0].color).toBe('currentcolor')
  })
  it('turns down what is not a shadow', () => {
    for (const s of ['none', 'Press', '10 20 30', '0 8px 24px red blue', '0', '1px 2px -3px #000', 'calc(1px) 2px', '']) expect(isShadowString(s), s).toBe(false)
  })
  it('formats back compactly and round-trips', () => {
    const s = '0 8px 24px rgba(0, 0, 0, 0.12), inset 0 0 0 1px #e5e5e5'
    expect(formatShadow(parseShadow(s)!)).toBe(s)
    expect(formatShadow([{ inset: false, x: 1.234, y: -2, blur: 0, spread: 0, color: '#000' }])).toBe('1.23px -2px 0 #000')
  })
  it('is its own kind, after colours and gradients', () => {
    expect(kindOf('0 8px 24px rgba(0,0,0,.1)')).toBe('shadow')
    expect(kindOf('#000')).toBe('color')
    expect(kindOf('hello world')).toBe('string')
  })
})
