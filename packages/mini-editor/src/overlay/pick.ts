// Pick mode: read the props of any element on the page that are hard to get right by reading code
// (spacing, type, colour, radius, shadow, blur, motion, layering, focal point, copy) as tunable rows.
// Edits apply as inline styles while tuning; Save writes them to the rule or JSX that set them.
import { bezier } from '../values'
import type { TuneOptions } from '../values'
import { equal, plain } from '../kinds'
import type { PickTarget, Store } from '../store'

export interface PickProp {
  /** Row name, and the CSS property it writes unless `css` lists longhands. */
  prop: string
  value: any
  opts: TuneOptions
  /** The value as CSS text. */
  text: (v: any) => string
  /** The CSS properties this row sets (padding-block sets top and bottom). Empty for copy text. */
  css: string[]
}

const px = (s: string) => parseFloat(s) || 0
const r2 = (n: number) => Math.round(n * 100) / 100
const pxText = (v: number) => `${r2(v)}px`
const range = (v: number, lo: number, hi: number, step = 1): TuneOptions => ({ min: Math.min(lo, Math.floor(v)), max: Math.max(hi, Math.ceil(v * 2)), step, unit: 'px' })

/** rgb()/rgba() as hex, which reads better in rows and prompts; other colour spaces stay as written. */
export function hexColor(c: string): string {
  const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(c.trim())
  if (!m) return c
  const h = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0')
  let a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])
  return `#${h(+m[1])}${h(+m[2])}${h(+m[3])}${a < 1 ? h(a * 255) : ''}`
}

const transparent = (c: string) => c === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(c) || /\/\s*0\)$/.test(c)

const KEYWORD_EASE: Record<string, number[]> = {
  ease: [0.25, 0.1, 0.25, 1],
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
  linear: [0, 0, 1, 1],
}

export function parseEase(s: string): number[] | null {
  const t = s.trim()
  if (KEYWORD_EASE[t]) return KEYWORD_EASE[t]
  const m = /^cubic-bezier\(([^)]+)\)$/.exec(t)
  if (!m) return null
  const n = m[1].split(',').map(Number)
  return n.length === 4 && n.every(Number.isFinite) ? n : null
}

/** The element's own text, when it is one text node (a label, a heading, a button). */
export function ownText(el: Element): Text | null {
  const texts = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent!.trim()) as Text[]
  if (texts.length !== 1 || [...el.children].some((c) => (c as HTMLElement).innerText?.trim())) return null
  return texts[0]
}

/** One row for four sides when they agree, two when the axes do, else four. */
function sides(prop: string, cs: CSSStyleDeclaration, names: [string, string, string, string], o: (v: number) => TuneOptions): PickProp[] {
  const v = names.map((n) => px(cs.getPropertyValue(n)))
  const row = (name: string, value: number, css: string[]): PickProp => ({ prop: name, value: r2(value), opts: o(value), text: pxText, css })
  if (v.every((x) => x === v[0])) return [row(prop, v[0], names)]
  if (v[0] === v[2] && v[1] === v[3]) return [row(`${prop}-block`, v[0], [names[0], names[2]]), row(`${prop}-inline`, v[1], [names[1], names[3]])]
  return names.map((n, i) => row(n, v[i], [n]))
}

/** The tunable props of an element, read from its computed style. Only what applies to it is listed. */
export function propsOf(el: Element): PickProp[] {
  const cs = getComputedStyle(el)
  const out: PickProp[] = []
  const add = (p: PickProp) => out.push(p)
  const text = ownText(el)
  // type rows for anything that holds text of its own, even mixed with inline elements (<h1>Edit <code>x</code></h1>)
  const typed = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())
  const isImg = el.tagName === 'IMG' || el.tagName === 'VIDEO'
  const isSvg = el instanceof SVGElement
  const bg = cs.backgroundColor
  const gradient = /gradient\(/.test(cs.backgroundImage) ? cs.backgroundImage : ''
  const bw = px(cs.borderTopWidth)
  const hasBorder = bw > 0 && cs.borderTopStyle !== 'none'
  const shadow = cs.boxShadow !== 'none' ? cs.boxShadow : ''
  const boxy = !transparent(bg) || !!gradient || hasBorder || !!shadow || isImg

  if (text) add({ prop: 'text', value: text.textContent!.trim(), opts: {}, text: (v) => String(v), css: [] })

  // spacing
  const pads = sides('padding', cs, ['padding-top', 'padding-right', 'padding-bottom', 'padding-left'], (v) => range(v, 0, 64))
  if (boxy || pads.some((p) => p.value)) out.push(...pads)
  if (/flex|grid/.test(cs.display)) {
    const rg = px(cs.rowGap), cg = px(cs.columnGap)
    if (rg === cg) add({ prop: 'gap', value: r2(rg), opts: range(rg, 0, 64), text: pxText, css: ['row-gap', 'column-gap'] })
    else {
      add({ prop: 'row-gap', value: r2(rg), opts: range(rg, 0, 64), text: pxText, css: ['row-gap'] })
      add({ prop: 'column-gap', value: r2(cg), opts: range(cg, 0, 64), text: pxText, css: ['column-gap'] })
    }
  }
  const margins = sides('margin', cs, ['margin-top', 'margin-right', 'margin-bottom', 'margin-left'], (v) => ({ ...range(v, 0, 64), min: Math.min(-32, Math.floor(v)) }))
  if (margins.some((p) => p.value)) out.push(...margins)

  // type
  if (typed) {
    const fs = px(cs.fontSize)
    add({ prop: 'font-size', value: r2(fs), opts: range(fs, 8, 72), text: pxText, css: ['font-size'] })
    if (cs.lineHeight !== 'normal') {
      const lh = r2(px(cs.lineHeight) / fs)
      add({ prop: 'line-height', value: lh, opts: { min: 0.8, max: 2.4, step: 0.01 }, text: (v) => String(r2(v)), css: ['line-height'] })
    }
    const ls = cs.letterSpacing === 'normal' ? 0 : px(cs.letterSpacing)
    add({ prop: 'letter-spacing', value: r2(ls), opts: { min: -4, max: 8, step: 0.1, unit: 'px' }, text: pxText, css: ['letter-spacing'] })
    add({ prop: 'font-weight', value: Number(cs.fontWeight) || 400, opts: { min: 100, max: 900, step: 100 }, text: (v) => String(v), css: ['font-weight'] })
    add({ prop: 'color', value: hexColor(cs.color), opts: {}, text: String, css: ['color'] })
  }

  // surface
  if (gradient) add({ prop: 'background', value: gradient, opts: {}, text: String, css: ['background-image'] })
  else if (!transparent(bg)) add({ prop: 'background', value: hexColor(bg), opts: {}, text: String, css: ['background-color'] })
  const radii = ['border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius'].map((n) => px(cs.getPropertyValue(n)))
  if (boxy || radii.some(Boolean)) {
    if (radii.every((r) => r === radii[0])) add({ prop: 'border-radius', value: r2(radii[0]), opts: range(radii[0], 0, 48), text: pxText, css: ['border-radius'] })
    else
      ['top-left', 'top-right', 'bottom-right', 'bottom-left'].forEach((c, i) =>
        add({ prop: `border-${c}-radius`, value: r2(radii[i]), opts: range(radii[i], 0, 48), text: pxText, css: [`border-${c}-radius`] }),
      )
  }
  if (hasBorder) {
    add({ prop: 'border-width', value: r2(bw), opts: { min: 0, max: Math.max(8, bw * 2), step: 0.5, unit: 'px' }, text: pxText, css: ['border-width'] })
    add({ prop: 'border-color', value: hexColor(cs.borderTopColor), opts: {}, text: String, css: ['border-color'] })
  }
  if (shadow) add({ prop: 'box-shadow', value: shadow, opts: {}, text: String, css: ['box-shadow'] })
  const op = Number(cs.opacity)
  if (op < 1) add({ prop: 'opacity', value: r2(op), opts: { min: 0, max: 1, step: 0.01 }, text: (v) => String(r2(v)), css: ['opacity'] })
  for (const [name, css] of [['blur', 'filter'], ['backdrop-blur', 'backdrop-filter']] as const) {
    const m = /blur\(([\d.]+)px\)/.exec(cs.getPropertyValue(css))
    if (m) add({ prop: name, value: r2(+m[1]), opts: { min: 0, max: Math.max(40, +m[1] * 2), step: 0.5, unit: 'px' }, text: (v) => cs.getPropertyValue(css).replace(/blur\([\d.]+px\)/, `blur(${r2(v)}px)`), css: [css] })
  }

  // motion
  const dur = parseFloat(cs.transitionDuration.split(',')[0]) * (cs.transitionDuration.includes('ms') ? 1 : 1000)
  if (dur > 0) {
    add({ prop: 'duration', value: Math.round(dur), opts: { min: 0, max: Math.max(1000, dur * 2), step: 10, unit: 'ms' }, text: (v) => `${Math.round(v)}ms`, css: ['transition-duration'] })
    const delay = parseFloat(cs.transitionDelay.split(',')[0]) * (cs.transitionDelay.includes('ms') ? 1 : 1000)
    if (delay) add({ prop: 'delay', value: Math.round(delay), opts: { min: 0, max: Math.max(1000, delay * 2), step: 10, unit: 'ms' }, text: (v) => `${Math.round(v)}ms`, css: ['transition-delay'] })
    const ease = parseEase(splitTop(cs.transitionTimingFunction)[0])
    if (ease) add({ prop: 'easing', value: bezier(ease[0], ease[1], ease[2], ease[3]), opts: {}, text: (v) => `cubic-bezier(${[...v].map(r2).join(', ')})`, css: ['transition-timing-function'] })
  }

  // layout
  if (cs.position !== 'static') {
    for (const side of ['top', 'left'] as const) {
      const v = cs.getPropertyValue(side)
      if (v !== 'auto' && v.endsWith('px')) add({ prop: side, value: r2(px(v)), opts: { min: Math.min(-200, px(v) * 2), max: Math.max(400, px(v) * 2), step: 1, unit: 'px' }, text: pxText, css: [side] })
    }
    if (cs.zIndex !== 'auto') add({ prop: 'z-index', value: Number(cs.zIndex), opts: { min: Math.min(-10, +cs.zIndex), max: Math.max(100, +cs.zIndex), step: 1 }, text: String, css: ['z-index'] })
  }
  if (isSvg && el.tagName.toLowerCase() === 'svg') {
    const w = (el as SVGSVGElement).getBoundingClientRect().width
    add({ prop: 'size', value: r2(w), opts: range(w, 8, 64), text: pxText, css: ['width', 'height'] })
  }
  if (isImg) {
    const [x, y] = cs.objectPosition.split(' ').map((s) => (s.endsWith('%') ? parseFloat(s) : 50))
    add({ prop: 'focal-point', value: [x, y], opts: { min: 0, max: 100, step: 1 }, text: (v) => `${r2(v[0])}% ${r2(v[1])}%`, css: ['object-position'] })
  }
  return out
}

/** Split a comma list at the top level (commas inside parentheses stay). */
export function splitTop(s: string): string[] {
  const out: string[] = []
  let depth = 0, cur = ''
  for (const ch of s) {
    if (ch === '(') depth++
    else if (ch === ')') depth--
    if (ch === ',' && !depth) (out.push(cur.trim()), (cur = ''))
    else cur += ch
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

/** A short name for the element: tag, then id or first class. */
export function labelOf(el: Element): string {
  const tag = el.tagName.toLowerCase()
  if (el.id) return `${tag}#${el.id}`
  const cls = [...el.classList].find((c) => !/^(css|sc|jsx|svelte)-|^_|[:[\]/]/.test(c))
  return cls ? `${tag}.${cls}` : tag
}

/** A selector that finds this element again: the shortest ancestor path that is unique on the page. */
export function selectorOf(el: Element): string {
  const parts: string[] = []
  let node: Element | null = el
  while (node && node !== document.documentElement) {
    const tag = node.tagName.toLowerCase()
    if (node.id && /^[A-Za-z][\w-]*$/.test(node.id)) {
      parts.unshift(`#${node.id}`)
      break
    }
    const cls = [...node.classList].filter((c) => /^[A-Za-z_][\w-]*$/.test(c)).slice(0, 2)
    let part = tag + cls.map((c) => '.' + c).join('')
    const parent: Element | null = node.parentElement
    if (parent) {
      const same = [...parent.children].filter((c) => c.tagName === node!.tagName && cls.every((k) => c.classList.contains(k)))
      if (same.length > 1) part += `:nth-of-type(${[...parent.children].filter((c) => c.tagName === node!.tagName).indexOf(node) + 1})`
    }
    parts.unshift(part)
    try {
      if (document.querySelectorAll(parts.join(' > ')).length === 1) break
    } catch {}
    node = parent
  }
  return parts.join(' > ')
}

const groups = new WeakMap<Element, string>()

/** The file:line:col the dev transform put on the JSX element, if any. */
export const srcOf = (el: Element) => el.getAttribute('data-me-src') ?? undefined

/** Specificity of one selector as a sortable number: ids, then classes, attributes and pseudo-classes, then types. */
export function specificity(sel: string): number {
  const s = sel.replace(/:where\([^)]*\)/g, '').replace(/::?(before|after|first-line|first-letter|placeholder|marker|selection)\b/g, ' x')
  const ids = (s.match(/#[\w-]+/g) ?? []).length
  const classes = (s.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g) ?? []).length
  const types = (s.replace(/\[[^\]]*\]|\([^)]*\)/g, '').match(/(^|[\s>+~(])[a-zA-Z][\w-]*/g) ?? []).length
  return ids * 10000 + classes * 100 + types
}

/** Which source file a stylesheet came from, if the dev server says: Vite's style tags, or a same-origin link. */
function sheetFile(sheet: CSSStyleSheet | null): string | null {
  const node = sheet?.ownerNode as Element | null
  if (!node) return null
  const vite = node.getAttribute('data-vite-dev-id')
  if (vite) return vite
  if (node.tagName === 'LINK') {
    const u = new URL((node as HTMLLinkElement).href, location.href)
    if (u.origin !== location.origin) return null
    // bundled CSS (Next, webpack): the server looks the rule up in the project's stylesheets
    return u.pathname.startsWith('/_next/') || !u.pathname.endsWith('.css') ? '' : u.pathname
  }
  // a <style> written in a plain page is part of that page's file; elsewhere a bundler injected it
  if (node.tagName === 'STYLE') return document.querySelector('script[type="importmap"]') ? pageFile() : ''
  return null
}

const pageFile = () => (location.pathname.endsWith('/') ? location.pathname + 'index.html' : location.pathname)

/**
 * The rule that wins for these longhands on the element, by !important, specificity and order. With no
 * longhands: the element's own most specific rule from a file Save can write.
 */
export function winningRule(el: Element, longhands: string[]): { sheet: CSSStyleSheet; selector: string; declared: string; media: string } | null {
  let best: { sheet: CSSStyleSheet; selector: string; declared: string; media: string; score: number } | null = null
  let order = 0
  // parent: the selector a nested rule's & stands for. Nested rules count for the cascade but are not Save targets.
  // media: the @media conditions around the rule, so Save picks the same copy of a repeated selector
  const visit = (rules: CSSRuleList, sheet: CSSStyleSheet, parent = '', media = '') => {
    for (const r of rules) {
      order++
      if (r instanceof CSSMediaRule && !matchMedia(r.media.mediaText).matches) continue
      if (r instanceof CSSStyleRule) {
        const full = !parent ? r.selectorText : r.selectorText.split(',').map((p) => (p.includes('&') ? p.replaceAll('&', `:is(${parent})`) : `:is(${parent}) ${p}`)).join(',')
        const sets = longhands.length ? longhands.filter((l) => r.style.getPropertyValue(l)) : sheetFile(sheet) !== null ? ['*'] : []
        if (sets.length) {
          // the cursor is on the element while picking: its :hover rules match, but they are not its look
          const parts = full.split(',').filter((p) => {
            if (/:(hover|active|focus)/.test(p)) return false
            try {
              return el.matches(p)
            } catch {
              return false
            }
          })
          if (parts.length) {
            const imp = sets.some((l) => r.style.getPropertyPriority(l) === 'important') ? 1e9 : 0
            const score = imp + Math.max(...parts.map(specificity)) * 1e4 + order
            if ((!best || score >= best.score) && (longhands.length || !parent)) best = { sheet: parent ? (null as any) : sheet, selector: r.selectorText, declared: longhands.length ? r.style.getPropertyValue(sets[0]) : '', media, score }
          }
        }
      }
      if ('cssRules' in r && (r as CSSGroupingRule).cssRules) {
        const m = r instanceof CSSMediaRule ? [media, r.media.mediaText.replace(/\s+/g, '').toLowerCase()].filter(Boolean).join('&') : media
        visit((r as CSSGroupingRule).cssRules, sheet, r instanceof CSSStyleRule ? (parent ? `:is(${parent}) ${r.selectorText}` : r.selectorText) : parent, m)
      }
    }
  }
  for (const sheet of document.styleSheets) {
    try {
      visit(sheet.cssRules, sheet)
    } catch {} // cross-origin sheets cannot be read
  }
  return best
}

/** Where Save writes a row. An inline style or no known rule falls back to the JSX element. */
export function targetOf(el: Element, css: string[], text: boolean): PickTarget | null {
  const src = srcOf(el)
  if (text) return src ? { src } : document.querySelector('script[type="importmap"]') ? { page: pageFile() } : null
  const inline = css.some((c) => (el as HTMLElement).style?.getPropertyValue(c))
  if (!inline) {
    const win = winningRule(el, css)
    const file = win && sheetFile(win.sheet)
    if (win && file !== null) return { rule: { file, selector: win.selector, media: win.media }, ...unitOf(el, css, win.declared) }
    // inherited, default or nested: the element's own rule is a better home than an inline style, when it has one
    if (!win || file === null) {
      const own = winningRule(el, [])
      if (own) return { rule: { file: sheetFile(own.sheet)!, selector: own.selector, media: own.media } }
    }
  }
  return src ? { src } : null
}

/**
 * Keep the unit the source wrote: a row tunes px, but -0.02em stays em. The factor comes from what the
 * browser computed for the declared number.
 */
function unitOf(el: Element, css: string[], declared: string): { unit?: { suffix: string; per: number } } {
  const m = /^(-?[\d.]+)(em|rem|%|vw|vh|ch)$/.exec(declared.trim())
  if (!m || !+m[1] || css.length !== 1) return {}
  const computed = parseFloat(getComputedStyle(el).getPropertyValue(css[0]))
  if (!Number.isFinite(computed) || !computed) return {}
  return { unit: { suffix: m[2], per: computed / +m[1] } }
}

/** Add rows for an element's props. Picking the same element again returns its group. */
export function addPick(store: Store, el: Element): string {
  const known = groups.get(el)
  if (known && store.order.some((id) => store.entries.get(id)?.pick?.group === known)) return known
  let group = labelOf(el)
  const taken = new Set(store.order.map((id) => store.entries.get(id)!.pick?.group ?? id.slice(0, id.lastIndexOf('.'))))
  for (let n = 2; taken.has(group); n++) group = `${labelOf(el)}~${n}`
  groups.set(el, group)
  const selector = selectorOf(el)
  const style = (el as HTMLElement).style
  for (const p of propsOf(el)) {
    const id = `${group}.${p.prop}`
    const e = store.read(id, p.value, p.opts)
    e.pick = { group, el, prop: p.prop, css: p.css, text: p.text, selector, src: srcOf(el), target: targetOf(el, p.css, p.prop === 'text') }
    if (p.prop === 'text') {
      const node = ownText(el)!
      const raw = node.data
      store.on(id, (v) => (node.data = equal(plain(v), e.saved) ? raw.replace(raw.trim(), String(e.saved)) : raw.replace(raw.trim(), String(v))))
      continue
    }
    // while tuning the row wins over every rule; back at the saved value the page's own style returns
    const orig = p.css.map((c) => [c, style.getPropertyValue(c), style.getPropertyPriority(c)] as const)
    store.on(id, (v) => {
      const back = equal(plain(v), e.saved)
      for (const [c, val, prio] of orig) {
        if (back) val ? style.setProperty(c, val, prio) : style.removeProperty(c)
        else style.setProperty(c, p.text(v), 'important')
      }
    })
  }
  return group
}

/** Let go of an element: its rows go and the page gets its own style back. */
export function dropPick(store: Store, group: string) {
  const ids = store.order.filter((id) => store.entries.get(id)?.pick?.group === group)
  for (const id of ids) store.reset(id)
  store.remove(ids)
}
