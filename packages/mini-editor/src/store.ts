// Dev-only store: registry, history, snapshots, save.
import { assignDeep, equal, kindOf, make, plain, type Kind } from './kinds'
import type { TuneOptions } from './values'
import { forgetEndpoint, friendlyError, readJson, replyError, resolveEndpoint, tokenFor } from './endpoint'

export interface Entry {
  id: string
  kind: Kind
  value: any // canonical value, mutated in place for objects
  snapshot: any // fresh copy per version, for React
  saved: any // what the source file holds
  src: any // the literal the code last passed in
  opts: TuneOptions
  loc?: string
  version: number
  /** Literals the source held earlier this session, oldest first. */
  readonly was?: any[]
  /** Set for a prop of a picked element: where it lives on the page and how to write it. */
  pick?: PickInfo
}

export interface PickInfo {
  /** The group heading, shared by every row of one element. */
  group: string
  el: Element
  /** The row name: a CSS property, a shorthand like padding-block, or text. */
  prop: string
  /** The CSS longhands the row sets; empty for copy text. */
  css: string[]
  /** The value as CSS text. */
  text: (v: any) => string
  selector: string
  /** file:line:col of the JSX element, when the dev transform tagged it. */
  src?: string
  /** Where Save writes this row: the winning rule's file and selector, the JSX element, or a plain page. Null: nowhere known. */
  target: PickTarget | null
}

export interface PickTarget {
  rule?: { file: string; selector: string; media?: string }
  src?: string
  page?: string
  /** The rule writes this unit: px from the row divided by per (em, rem, %). */
  unit?: { suffix: string; per: number }
}

// Rows whose name is the CSS property (or shorthand) Save writes. The rest write their longhands.
const CSS_ROWS = /^(padding|margin)(-(block|inline|top|right|bottom|left))?$|^(gap|row-gap|column-gap|border-radius|border-(top|bottom)-(left|right)-radius|font-size|line-height|letter-spacing|font-weight|color|border-width|border-color|box-shadow|opacity|top|left|z-index)$/

/** The CSS changes a picked row asks Save for. */
export function pickChanges(e: Entry): { name: string; longhands: string[]; value: string; before: string }[] {
  const p = e.pick!
  const u = p.target?.unit
  const conv = (v: any) => {
    const t = p.text(v)
    const m = u && /^(-?[\d.]+)px$/.exec(t)
    return m ? `${Number((+m[1] / u!.per).toFixed(3))}${u!.suffix}` : t
  }
  const value = conv(e.value), before = conv(e.saved)
  if (p.prop === 'text') return [{ name: 'text', longhands: [], value, before }]
  if (CSS_ROWS.test(p.prop)) return [{ name: p.prop, longhands: p.css, value, before }]
  return p.css.map((c) => ({ name: c, longhands: [c], value, before }))
}

/** Record every literal an entry's file has held, so a hidden A/B take that matches one is not unsaved work. */
function track(e: Entry): Entry {
  let saved = e.saved
  const was: any[] = []
  Object.defineProperty(e, 'was', { value: was, enumerable: false })
  Object.defineProperty(e, 'saved', {
    enumerable: true,
    configurable: true,
    get: () => saved,
    set: (v) => {
      if (!equal(v, saved)) {
        was.push(saved)
        if (was.length > 16) was.shift()
      }
      saved = v
    },
  })
  return e
}

export interface SaveResult {
  id: string
  ok: boolean
  file?: string
  diff?: { before: string; after: string; line: number }[]
  error?: string
}

type Listener = () => void
interface HistoryItem { id: string; before: any; after: any }
/** One side of an A/B comparison. */
export interface Take { values: Record<string, any>; past: HistoryItem[]; future: HistoryItem[] }

export class Store {
  entries = new Map<string, Entry>()
  order: string[] = []
  version = 0
  past: HistoryItem[] = []
  future: HistoryItem[] = []
  /** A/B: the take that is live, or null when A/B is off. */
  showing: 'A' | 'B' | null = null
  /** A/B: the hidden take, with its own values and history. */
  other: Take | null = null
  endpoint = '/__mini-editor'
  remote: ((msg: any) => void) | null = null
  onSaved: ((e: Entry) => void) | null = null
  /** The open editor. R3F gizmos follow this. */
  selected: string | null = null
  /** Point index inside a selected path. */
  point = 0
  /** Feature flags set by adapters, e.g. { r3f: true }. */
  caps: Record<string, any> = {}
  events = new EventTarget()
  private listeners = new Set<Listener>()
  private idListeners = new Map<string, Set<(v: any) => void>>()
  private drag: { id: string; before: any } | null = null
  private onFirst: (() => void) | null = null

  constructor(onFirst?: () => void) {
    this.onFirst = onFirst ?? null
  }

  read(id: string, value: any, opts: TuneOptions = {}, loc?: string): Entry {
    let e = this.entries.get(id)
    if (!e) {
      const kind = kindOf(value)
      e = track({ id, kind, value, snapshot: firstSnapshot(kind, value), saved: plain(value), src: plain(value), opts, loc, version: 0 })
      this.entries.set(id, e)
      this.order.push(id)
      this.bump()
      this.remote?.({ t: 'register', entry: this.wire(e) })
      if (this.onFirst) {
        const f = this.onFirst
        this.onFirst = null
        f()
      }
      return e
    }
    if (loc && !e.loc) e.loc = loc
    // The literal in code changed (hand or agent edit, then HMR): adopt it unless there are unsaved edits.
    const lit = plain(value)
    if (!equal(lit, e.src)) {
      const clean = this.isClean(e)
      e.src = lit
      e.saved = lit
      // This runs during a render: the caller reads the new snapshot now, subscribers hear after the render.
      if (clean) this.apply(e, lit, true)
      else queueMicrotask(() => this.bump())
    }
    return e
  }

  isClean(e: Entry) {
    return equal(plain(e.value), e.saved)
  }

  dirty() {
    return this.order.map((id) => this.entries.get(id)!).filter((e) => !this.isClean(e))
  }

  private apply(e: Entry, raw: any, deferNotify = false) {
    if (e.value !== null && typeof e.value === 'object') assignDeep(e.value, plain(raw))
    else e.value = plain(raw)
    e.snapshot = e.kind === 'uniforms' ? e.value : make(e.kind, plain(raw), e.value)
    e.version++
    const notify = () => {
      this.idListeners.get(e.id)?.forEach((fn) => fn(e.value))
      this.bump()
    }
    if (deferNotify) queueMicrotask(notify)
    else notify()
  }

  /** Set a value. Inside begin()/end() the drag is one history step. */
  set(id: string, raw: any, fromRemote = false) {
    const e = this.entries.get(id)
    if (!e || equal(plain(e.value), plain(raw))) return
    const before = plain(e.value)
    this.apply(e, raw)
    if (!this.drag || this.drag.id !== id) this.push({ id, before, after: plain(raw) })
    if (!fromRemote) this.remote?.({ t: 'set', id, value: plain(raw) })
  }

  begin(id: string) {
    const e = this.entries.get(id)
    if (e) this.drag = { id, before: plain(e.value) }
  }

  end() {
    const d = this.drag
    this.drag = null
    if (!d) return
    const e = this.entries.get(d.id)
    if (e && !equal(d.before, plain(e.value))) this.push({ id: d.id, before: d.before, after: plain(e.value) })
  }

  private push(h: HistoryItem) {
    this.past.push(h)
    if (this.past.length > 200) this.past.shift()
    this.future = []
  }

  undo() {
    const h = this.past.pop()
    if (!h) return
    this.future.push(h)
    this.setQuiet(h.id, h.before)
  }

  redo() {
    const h = this.future.pop()
    if (!h) return
    this.past.push(h)
    this.setQuiet(h.id, h.after)
  }

  private setQuiet(id: string, raw: any) {
    const e = this.entries.get(id)
    if (!e) return
    this.apply(e, raw)
    this.remote?.({ t: 'set', id, value: plain(raw) })
  }

  /** Treat `raw` as what the source holds (no history). */
  rebase(id: string, raw: any) {
    const e = this.entries.get(id)
    if (!e) return
    e.saved = plain(raw)
    this.apply(e, raw)
  }

  reset(id: string) {
    const e = this.entries.get(id)
    if (e) this.set(id, e.saved)
  }

  // A/B: capture freezes the current values as A and keeps tuning as B. Each take keeps its own
  // values and undo history; flipping swaps them, so neither side can lose an edit.
  capture() {
    if (this.showing) return
    this.end()
    this.other = { values: this.all(), past: this.past.slice(), future: this.future.slice() }
    this.showing = 'B'
    this.bump()
  }

  flip() {
    if (!this.showing || !this.other) return this.capture()
    this.end()
    const live: Take = { values: this.all(), past: this.past, future: this.future }
    const next = this.other
    this.load(next.values)
    this.past = next.past
    this.future = next.future
    this.other = live
    this.showing = this.showing === 'A' ? 'B' : 'A'
    this.bump()
  }

  /** Leave A/B, keeping the take that is showing. */
  clearAB() {
    this.other = null
    this.showing = null
    this.bump()
  }

  /** The values of one take, live or hidden. */
  take(side: 'A' | 'B'): Record<string, any> | null {
    if (!this.showing) return null
    return side === this.showing ? this.all() : this.other!.values
  }

  /** The hidden take's values that are unsaved work: neither what the file holds now nor a literal it held before. */
  otherDirty(): string[] {
    const o = this.other
    if (!o) return []
    return Object.keys(o.values).filter((id) => {
      const e = this.entries.get(id)
      const v = o.values[id]
      return !!e && !equal(v, e.saved) && !e.was?.some((w) => equal(w, v))
    })
  }

  private all() {
    const o: Record<string, any> = {}
    for (const [id, e] of this.entries) o[id] = plain(e.value)
    return o
  }

  private load(s: Record<string, any>) {
    for (const id in s) {
      const e = this.entries.get(id)
      if (e && !equal(plain(e.value), s[id])) this.setQuiet(id, s[id])
    }
  }

  async save(ids?: string[], o: { dry?: boolean } = {}): Promise<SaveResult[]> {
    const all = ids ? ids.map((id) => this.entries.get(id)!).filter(Boolean) : this.dirty()
    const g = globalThis as any
    const dry = o.dry || g.__MINI_EDITOR_DRY__
    // tune() values write to their call; picked props to the rule, JSX or page they came from (never in a dry run)
    const list = all.filter((e) => !e.pick)
    const picks = dry ? [] : all.filter((e) => e.pick)
    const out: SaveResult[] = []
    let source: string | undefined = dry ? g.__MINI_EDITOR_DRY_SOURCE__ : undefined
    // Find the save server first: a sidecar may have moved off a port another app holds. This also reads the
    // session token from /ping. Dry runs (demos) try too, but go on without a server.
    let base = this.endpoint
    if (list.length || picks.length) {
      try {
        base = await resolveEndpoint(this.endpoint, g.__MINI_EDITOR_ROOT_ID__)
      } catch (err) {
        if (!dry) {
          const error = friendlyError(err, this.endpoint)
          for (const e of [...list, ...picks]) out.push({ id: e.id, ok: false, error })
          this.bump()
          return out
        }
      }
    }
    const post = (route: string, body: any) => {
      const headers: Record<string, string> = { 'content-type': 'application/json' }
      const token = tokenFor(base)
      if (token) headers['x-mini-editor-token'] = token
      return fetch(base + route, { method: 'POST', headers, body: JSON.stringify(body) })
    }
    const send = async (route: string, body: any) => {
      let res = await post(route, body)
      let j = await readJson(res)
      if (res.status === 403 && j?.code === 'token') {
        // The dev server restarted with a new session: read the token again and retry once.
        forgetEndpoint(base)
        base = await resolveEndpoint(this.endpoint, g.__MINI_EDITOR_ROOT_ID__).catch(() => base)
        res = await post(route, body)
        j = await readJson(res)
      }
      return { res, j }
    }
    for (const e of list) {
      try {
        const { res, j } = await send('/save', { id: e.id, kind: e.kind, value: plain(e.value), saved: e.saved, loc: e.loc, dry, source })
        if (res.ok && j?.ok) {
          if (source !== undefined && typeof j.code === 'string') source = j.code
          e.saved = plain(e.value)
          this.onSaved?.(e)
          out.push({ id: e.id, ok: true, file: j.file, diff: j.diff })
        } else out.push({ id: e.id, ok: false, error: replyError(res.status, j) })
      } catch (err: any) {
        forgetEndpoint(base)
        out.push({ id: e.id, ok: false, error: friendlyError(err, base) })
      }
    }
    // one request per element and place it writes to
    const batches = new Map<string, Entry[]>()
    for (const e of picks) {
      const t = e.pick!.target
      if (!t) {
        out.push({ id: e.id, ok: false, error: 'Nothing on the page says where this comes from. Copy the prompt instead.' })
        continue
      }
      const key = e.pick!.group + ' ' + JSON.stringify(t)
      batches.set(key, [...(batches.get(key) ?? []), e])
    }
    for (const batch of batches.values()) {
      try {
        const { unit: _, ...target } = batch[0].pick!.target!
        const changes = batch.flatMap(pickChanges)
        let { res, j } = await send('/style', { ...target, changes })
        // a rule the server could not find in any stylesheet: the element's JSX still can hold the value
        const src = batch[0].pick!.src
        if (res.status === 404 && target.rule && src) ({ res, j } = await send('/style', { src, changes }))
        if (res.ok && j?.ok) {
          batch.forEach((e, i) => {
            e.saved = plain(e.value)
            out.push({ id: e.id, ok: true, file: j.file, diff: i ? [] : j.diff })
          })
        } else for (const e of batch) out.push({ id: e.id, ok: false, error: replyError(res.status, j) })
      } catch (err: any) {
        forgetEndpoint(base)
        for (const e of batch) out.push({ id: e.id, ok: false, error: friendlyError(err, base) })
      }
    }
    this.bump()
    return out
  }

  wire(e: Entry) {
    return { id: e.id, kind: e.kind, value: plain(e.value), saved: e.saved, opts: e.opts, loc: e.loc }
  }

  /** Remote panel side: mirror an entry that lives on another device. */
  mirror(w: ReturnType<Store['wire']>) {
    const existing = this.entries.get(w.id)
    if (existing) {
      existing.saved = w.saved
      this.apply(existing, w.value)
      return
    }
    const value = make(w.kind, w.value)
    this.entries.set(w.id, track({ id: w.id, kind: w.kind, value, snapshot: firstSnapshot(w.kind, value), saved: w.saved, src: w.saved, opts: w.opts ?? {}, loc: w.loc, version: 0 }))
    this.order.push(w.id)
    this.bump()
  }

  select(id: string | null, point = this.point) {
    if (this.selected === id && this.point === point) return
    this.selected = id
    this.point = point
    this.bump()
  }

  /** Forget entries (a picked element the person let go of), with their history. */
  remove(ids: string[]) {
    const gone = new Set(ids)
    for (const id of ids) {
      this.entries.delete(id)
      this.idListeners.delete(id)
    }
    this.order = this.order.filter((id) => !gone.has(id))
    this.past = this.past.filter((h) => !gone.has(h.id))
    this.future = this.future.filter((h) => !gone.has(h.id))
    if (this.selected && gone.has(this.selected)) this.selected = null
    this.bump()
  }

  /** Boot the UI now instead of on the first tune() call, so a page without tunables can pick elements. */
  wake() {
    const f = this.onFirst
    this.onFirst = null
    f?.()
  }

  /** Set an adapter flag and re-render the panel, which may already show a fallback for it. */
  setCap(name: string, value: any) {
    if (this.caps[name] === value) return
    this.caps[name] = value
    this.bump()
  }

  emit(name: string, detail?: any) {
    this.events.dispatchEvent(new CustomEvent(name, { detail }))
  }

  subscribe(fn: Listener) {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  on(id: string, fn: (v: any) => void) {
    let s = this.idListeners.get(id)
    if (!s) this.idListeners.set(id, (s = new Set()))
    s.add(fn)
    return () => void s!.delete(fn)
  }

  private bump() {
    this.version++
    this.listeners.forEach((fn) => fn())
  }
}

/**
 * The first snapshot is a copy, like every later one: value is updated in place, and a renderer that kept
 * the first arrays as its previous props (R3F does) would see the new ones as unchanged. Uniforms stay live.
 */
function firstSnapshot(kind: Kind, value: any) {
  return value && typeof value === 'object' && kind !== 'uniforms' ? make(kind, plain(value), value) : value
}
