// Save for picked elements: CSS rules, JSX style props and copy text, written byte-precise.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkChanges, cssRules, patchCss, patchHtmlText, patchJsx, saveStyle } from '../src/server/style'

const ch = (name: string, value: string, longhands = [name], before?: string) => ({ name, value, longhands, before })

describe('CSS rules', () => {
  const css = `/* card */\n.card {\n  padding: 12px 16px;\n  border-radius: 10px;\n  color: #141414\n}\n@media (min-width: 600px) {\n  .card .t { font-size: 15px; }\n}\n.a,\n.b > .c { margin: 0 }\n`
  it('finds rules at any depth', () => {
    expect(cssRules(css).map((r) => r.selector)).toEqual(['.card', '.card .t', '.a,\n.b > .c'])
  })
  it('replaces a declaration and keeps every other byte', () => {
    const r = patchCss(css, '.card', [ch('border-radius', '14px')])
    expect(r.code).toBe(css.replace('border-radius: 10px', 'border-radius: 14px'))
  })
  it('edits a box shorthand in place for one axis', () => {
    expect(patchCss(css, '.card', [ch('padding-inline', '20px', ['padding-right', 'padding-left'])]).code).toContain('padding: 12px 20px;')
    expect(patchCss(css, '.card', [ch('padding-block', '16px', ['padding-top', 'padding-bottom'])]).code).toContain('padding: 16px;')
    expect(patchCss(css, '.card', [ch('padding', '8px', ['padding-top', 'padding-right', 'padding-bottom', 'padding-left'])]).code).toContain('padding: 8px;')
  })
  it('adds a missing declaration in the rule layout, with a semicolon after the last one', () => {
    const r = patchCss(css, '.card', [ch('letter-spacing', '-0.2px')])
    expect(r.code).toContain('  color: #141414;\n  letter-spacing: -0.2px;\n}')
    expect(patchCss(css, '.card .t', [ch('line-height', '1.3')]).code).toContain('.card .t { font-size: 15px; line-height: 1.3; }')
  })
  it('matches selectors the way the browser prints them, and CSS modules names', () => {
    expect(patchCss(css, '.a, .b > .c', [ch('margin', '4px')]).code).toContain('.b > .c { margin: 4px }')
    expect(patchCss(`.card { gap: 4px }`, '._card_x8k2a', [ch('gap', '6px', ['row-gap', 'column-gap'])]).code).toBe('.card { gap: 6px }')
  })
  it('refuses values that could escape the declaration', () => {
    for (const v of ['1px; color: red', '1px }', 'red /* x', '</style>', 'a\nb']) expect(() => checkChanges([ch('color', v)])).toThrow()
    expect(() => checkChanges([ch('color;x', 'red')])).toThrow()
    expect(checkChanges([ch('color', ' #fff ')])[0].value).toBe('#fff')
  })
})

describe('JSX', () => {
  const src = `export function A() {\n  return (\n    <div className="hero" style={{ borderRadius: 12, color: '#111' }}>\n      Hello there\n    </div>\n  )\n}\n`
  it('replaces literals in the style object, numbers for px', () => {
    const r = patchJsx(src, 'a.tsx', 3, 5, [ch('border-radius', '16px'), ch('color', '#222222')])
    expect(r.code).toContain(`style={{ borderRadius: 16, color: '#222222' }}`)
  })
  it('adds missing keys inline, or a style prop when there is none', () => {
    expect(patchJsx(src, 'a.tsx', 3, 5, [ch('padding', '20px')]).code).toContain(`style={{ borderRadius: 12, color: '#111', padding: 20 }}`)
    const bare = `const B = () => <p className="x">Hi</p>\n`
    expect(patchJsx(bare, 'b.jsx', 1, 17, [ch('font-size', '18px'), ch('line-height', '1.4')]).code).toBe(`const B = () => <p style={{ fontSize: 18, lineHeight: 1.4 }} className="x">Hi</p>\n`)
  })
  it('adds keys on their own lines in a multiline style object', () => {
    const multi = `const C = () => (\n  <div\n    style={{\n      gap: 8,\n    }}\n  />\n)\n`
    expect(patchJsx(multi, 'c.tsx', 2, 3, [ch('padding', '4px')]).code).toContain(`      gap: 8,\n      padding: 4,\n    }}`)
  })
  it('edits copy text and keeps its whitespace', () => {
    expect(patchJsx(src, 'a.tsx', 3, 5, [ch('text', 'Hi there', [], 'Hello there')]).code).toContain('>\n      Hi there\n    </div>')
  })
  it('says why when a value comes from an expression', () => {
    const expr = `const D = ({ r }) => <div style={{ borderRadius: r }} />\n`
    expect(() => patchJsx(expr, 'd.tsx', 1, 22, [ch('border-radius', '4px')])).toThrow(/expression/)
    expect(() => patchJsx(src, 'a.tsx', 9, 1, [ch('color', 'red')])).toThrow(/moved/)
  })
})

describe('plain HTML text', () => {
  it('edits text that appears once', () => {
    expect(patchHtmlText('<h1>\n  Plain page\n</h1>', 'Plain page', 'My page').code).toBe('<h1>\n  My page\n</h1>')
    expect(() => patchHtmlText('<b>x</b><i>x</i>', 'x', 'y')).toThrow(/more than once/)
  })
})

describe('saveStyle', () => {
  const project = () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-editor-style-'))
    fs.mkdirSync(path.join(root, 'src'))
    fs.writeFileSync(path.join(root, 'src/app.css'), `.btn {\n  padding: 0 14px;\n}\n`)
    fs.writeFileSync(path.join(root, 'src/App.tsx'), `export const App = () => <button className="btn">Go</button>\n`)
    fs.writeFileSync(path.join(root, 'secret.txt'), 'x')
    return root
  }
  it('writes a rule by its Vite dev id and reports the changed line', () => {
    const root = project()
    const r = saveStyle(root, { rule: { file: path.join(root, 'src/app.css'), selector: '.btn' }, changes: [ch('padding-inline', '18px', ['padding-right', 'padding-left'])] })
    expect(r).toEqual({ ok: true, file: 'src/app.css', diff: [{ line: 2, before: '  padding: 0 14px;', after: '  padding: 0 18px;' }] })
    expect(fs.readFileSync(path.join(root, 'src/app.css'), 'utf8')).toBe(`.btn {\n  padding: 0 18px;\n}\n`)
  })
  it('writes JSX by data-me-src, and copy text with it', () => {
    const root = project()
    saveStyle(root, { src: 'src/App.tsx:1:26', changes: [ch('text', 'Start', [], 'Go'), ch('border-radius', '8px')] })
    expect(fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8')).toBe(`export const App = () => <button style={{ borderRadius: 8 }} className="btn">Start</button>\n`)
  })
  it('never leaves the root or writes other file types', () => {
    const root = project()
    expect(() => saveStyle(root, { rule: { file: '../x.css', selector: '.a' }, changes: [ch('color', 'red')] })).toThrow(/outside/)
    expect(() => saveStyle(root, { rule: { file: 'secret.txt', selector: '.a' }, changes: [ch('color', 'red')] })).toThrow(/\.css/)
    expect(() => saveStyle(root, { src: '../../etc/a.tsx:1:1', changes: [ch('color', 'red')] })).toThrow(/outside/)
    expect(() => saveStyle(root, { changes: [ch('color', 'red')] })).toThrow(/prompt/)
  })
})

describe('bundled CSS', () => {
  it('unhashes CSS modules names from Vite, Turbopack and webpack', async () => {
    const { unhash } = await import('../src/server/style')
    expect(unhash('._intro_x8k2a h1')).toBe('.intro h1')
    expect(unhash('.page-module__E0kJGG__intro h1')).toBe('.intro h1')
    expect(unhash('.page_intro__aB3x9 > p')).toBe('.intro > p')
    expect(unhash('.btn-primary:hover')).toBe('.btn-primary:hover')
  })
  it('finds the stylesheet for a rule when the browser could not say, by module name when two hold it', async () => {
    const { searchRule } = await import('../src/server/style')
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-editor-search-'))
    fs.mkdirSync(path.join(root, 'app'))
    fs.writeFileSync(path.join(root, 'app/page.module.css'), `.intro h1 { font-size: 40px; }\n`)
    fs.writeFileSync(path.join(root, 'app/other.module.css'), `.intro h1 { color: red; }\n`)
    fs.writeFileSync(path.join(root, 'app/globals.css'), `body { margin: 0 }\n`)
    expect(searchRule(root, '.page-module__E0kJGG__intro h1')).toBe(path.join(root, 'app/page.module.css'))
    expect(searchRule(root, 'body')).toBe(path.join(root, 'app/globals.css'))
    expect(() => searchRule(root, '._intro_x8k2a h1')).toThrow(/2 stylesheets/)
    expect(() => searchRule(root, '.nope')).toThrow(/Could not find/)
  })
})

describe('breakpoints', () => {
  it('saves into the copy of a rule the browser matched, top level or inside @media', async () => {
    const { patchCss } = await import('../src/server/style')
    const css = `.intro h1 { font-size: 40px; }\n\n@media (max-width: 600px) {\n  .intro h1 { font-size: 32px; }\n}\n`
    const ch = [{ name: 'font-size', longhands: ['font-size'], value: '48px' }]
    expect(patchCss(css, '.intro h1', ch, '').code).toContain(`.intro h1 { font-size: 48px; }\n\n@media`)
    expect(patchCss(css, '.intro h1', ch, '(max-width: 600px)').code).toContain(`.intro h1 { font-size: 48px; }\n}`)
    expect(patchCss(css, '.intro h1', ch).code).toContain(`.intro h1 { font-size: 48px; }\n}`)
  })
})
