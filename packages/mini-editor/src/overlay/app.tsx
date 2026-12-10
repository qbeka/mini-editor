import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { Entry, SaveResult, Store } from '../store'
import { plain, type Kind } from '../kinds'
import { samplePath, type Vec } from '../values'
import { bezierAt, springAt, settleTime } from './motion'
import { calmError, pairChars, stripLine } from './diff'
import { Bar, Icon, Seg, useDrag, zoomOf } from './ui'
import { JsonEditor, StringEditor, VecEditor } from './editors/basic'
import { BezierEditor } from './editors/bezier'
import { SpringEditor } from './editors/spring'
import { ColorEditor, GradientEditor } from './editors/color'
import { PathEditor } from './editors/path'
import { BoxEditor, boxSize } from './editors/box'
import { CameraEditor, TransformEditor, UniformsEditor } from './editors/scene'
import type { EditorProps } from './editors/types'
import { addPick, dropPick } from './pick'
import { Picker } from './picker'
import { promptFor } from './prompt'
import { ShadowEditor } from './editors/shadow'
import { parseShadow } from '../shadow'

const EDITORS: Partial<Record<Kind, (p: EditorProps) => any>> = {
  bezier: BezierEditor,
  spring: SpringEditor,
  color: ColorEditor,
  gradient: GradientEditor,
  shadow: ShadowEditor,
  path: PathEditor,
  vec2: VecEditor,
  vec3: VecEditor,
  box: BoxEditor,
  transform: TransformEditor,
  camera: CameraEditor,
  uniforms: UniformsEditor,
  string: StringEditor,
  json: JsonEditor,
}

const ss = {
  get: (k: string) => {
    try {
      return sessionStorage.getItem('mini-editor:' + k)
    } catch {
      return null
    }
  },
  set: (k: string, v: string) => {
    try {
      sessionStorage.setItem('mini-editor:' + k, v)
    } catch {}
  },
}

function useStore(store: Store) {
  const [, setV] = useState(0)
  useEffect(() => {
    let raf = 0
    const un = store.subscribe(() => {
      if (raf) return
      raf = requestAnimationFrame(() => {
        raf = 0
        setV(store.version)
      })
    })
    return () => (un(), cancelAnimationFrame(raf))
  }, [store])
}

export interface AppProps {
  store: Store
  root: HTMLElement
  remote?: boolean
  setTheme: (t: 'light' | 'dark') => void
  theme: 'light' | 'dark'
}

export function App({ store, root, setTheme, theme, remote }: AppProps) {
  useStore(store)
  const [open, setOpen] = useState(() => (ss.get('open') ?? (remote ? '1' : '0')) === '1')
  const [strip, setStrip] = useState<{ key: number; results: SaveResult[]; out?: boolean } | null>(null)
  const [saving, setSaving] = useState(false)
  const [copied, setCopied] = useState(0)
  // Pick mode: click an element on the page to get its props as rows. focus is the group whose element is marked.
  // the script tag and bookmarklet start in pick mode
  const [picking, setPicking] = useState(() => !!(globalThis as any).__MINI_EDITOR_STANDALONE__)
  const [focus, setFocus] = useState<string | null>(null)
  const pickingRef = useRef(picking)
  pickingRef.current = picking
  // The script tag and bookmarklet have no save server: Copy takes Save's place.
  const standalone = !!(globalThis as any).__MINI_EDITOR_STANDALONE__
  useEffect(() => {
    const on = () => setPicking(true)
    addEventListener('mini-editor:pick', on)
    return () => removeEventListener('mini-editor:pick', on)
  }, [])
  const panel = useRef<HTMLDivElement>(null)
  const pill = useRef<HTMLButtonElement>(null)
  const vw = useViewportWidth()
  // Focus follows the panel: into it on open, back to the pill on close when it was inside.
  const shadowActive = () => (root.getRootNode() as ShadowRoot | Document).activeElement
  const setOpenFocus = (next: boolean) => {
    const inside = !!panel.current?.contains(shadowActive())
    setOpen(next)
    requestAnimationFrame(() => {
      // into the panel, unless something in it already has focus by then
      if (next && !panel.current?.contains(shadowActive())) panel.current?.focus({ preventScroll: true })
      else if (inside) pill.current?.focus({ preventScroll: true })
    })
  }
  const toggleRef = useRef(setOpenFocus)
  toggleRef.current = setOpenFocus

  // Persist changes only: on mount the page may just have written these keys itself (init --demo).
  const mounted = useRef(false)
  useEffect(() => {
    if (mounted.current) ss.set('open', open ? '1' : '0')
  }, [open])
  // The key handler is registered once and reads live state through refs.
  const openRef = useRef(open)
  openRef.current = open
  useEffect(() => {
    const id = ss.get('selected')
    if (id && store.entries.has(id) && !store.selected) store.select(id)
    // start() can mount the panel before the page asks for it open (init --demo writes the key on load)
    if (ss.get('open') === '1' && !openRef.current) setOpen(true)
  }, [store.order.length])
  useEffect(() => {
    if (mounted.current) ss.set('selected', store.selected ?? '')
  }, [store.selected])
  useEffect(() => {
    mounted.current = true
  }, [])

  const dirty = store.dirty()
  const otherDirty = store.otherDirty().length > 0

  const savingRef = useRef(false)
  const save = async () => {
    // read live state: this also runs from the key handler, which can fire before a re-render
    if (!store.dirty().length || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    let results: SaveResult[]
    try {
      results = await store.save()
    } catch (err: any) {
      results = store.dirty().map((e) => ({ id: e.id, ok: false, error: String(err?.message ?? err) }))
    }
    savingRef.current = false
    setSaving(false)
    setStrip({ key: Date.now(), results })
    return results
  }
  ;(store as any).__save = save

  useEffect(() => {
    const typing = (e: KeyboardEvent) => {
      const t = (e.composedPath()[0] ?? e.target) as HTMLElement
      return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
    }
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (e.altKey && e.code === 'KeyT') {
        e.preventDefault()
        toggleRef.current(!openRef.current)
        return
      }
      if (e.altKey && e.code === 'KeyP') {
        e.preventDefault()
        setPicking(!pickingRef.current)
        return
      }
      if (!openRef.current) return
      if (mod && e.key.toLowerCase() === 's') {
        // a number being typed counts: commit it first
        const a = (root.getRootNode() as ShadowRoot).activeElement as HTMLElement | null
        if (a?.tagName === 'INPUT' && a.closest('.bar')) a.blur()
      }
      if (mod && e.key.toLowerCase() === 's' && store.dirty().length) {
        e.preventDefault()
        if ((globalThis as any).__MINI_EDITOR_STANDALONE__) copyPrompt(promptFor(store.dirty()), setCopied)
        else void (store as any).__save()
        return
      }
      // the page's own fields keep their undo; everywhere else undo is the panel's while it is open
      if (typing(e)) return
      const inside = e.composedPath().includes(root)
      if (mod && e.key.toLowerCase() === 'z' && (inside || (e.shiftKey ? store.future.length : store.past.length))) {
        e.preventDefault()
        if (e.shiftKey) store.redo()
        else store.undo()
        return
      }
      if (e.altKey && e.code === 'KeyA') {
        e.preventDefault()
        store.capture()
        return
      }
      if (e.key === '\\' && store.showing) {
        e.preventDefault()
        store.flip()
        return
      }
      if (e.key === 'Escape' && store.selected) store.select(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [store])

  const groups = new Map<string, Entry[]>()
  const picked = new Map<string, Entry[]>()
  for (const id of store.order) {
    const e = store.entries.get(id)!
    if (e.pick) {
      if (!picked.has(e.pick.group)) picked.set(e.pick.group, [])
      picked.get(e.pick.group)!.push(e)
      continue
    }
    const i = id.lastIndexOf('.')
    const g = i > 0 ? id.slice(0, i) : ''
    if (!groups.has(g)) groups.set(g, [])
    groups.get(g)!.push(e)
  }

  // The strip sits beside the panel when there is room, otherwise under it and the panel lifts.
  // Widths here are in the overlay's own CSS px; with --me-scale the viewport holds fewer of them.
  const scale = zoomOf(panel.current)
  const panelW = open ? (panel.current?.offsetWidth ?? 300) + 16 + 8 : 0
  const narrow = vw / scale - panelW - 16 < 360
  const [lift, setLift] = useState(0)
  const side = store.showing
  const abLabel = side
    ? `Compare A and B, showing ${side}${otherDirty ? `, ${side === 'A' ? 'B' : 'A'} unsaved` : ''}`
    : 'Compare A and B'

  const onPick = (el: Element) => {
    const g = addPick(store, el)
    setPicking(false)
    setFocus(g)
    if (!openRef.current) setOpenFocus(true)
  }
  const marked = open && !picking && focus ? picked.get(focus)?.[0]?.pick?.el ?? null : null

  return (
    <>
      <Picker picking={picking} show={marked} onPick={onPick} onCancel={() => setPicking(false)} />
      <button ref={pill} class="pill" data-open={open} inert={open} onClick={() => setOpenFocus(true)} aria-label="Open mini-editor">
        <Icon.logo />
        <span>Tune</span>
        <span class="count mono">{store.order.length}</span>
        <span class="dot" data-on={dirty.length > 0 || otherDirty} style={{ margin: 0 }} />
      </button>
      <div class="panel" ref={panel} data-open={open} inert={!open} tabIndex={-1} role="dialog" aria-label="mini-editor" style={{ '--lift': `${narrow && strip && !strip.out ? lift : 0}px` }}>
        <div class="head">
          <span class="title">
            <Icon.logo />
            Tune
          </span>
          <button class="icon" data-on={picking} aria-pressed={picking} onClick={() => setPicking(!picking)} aria-label="Pick an element" title="Pick ⌥P">
            <Icon.pick />
          </button>
          <button class="icon" disabled={!store.past.length} onClick={() => store.undo()} aria-label="Undo" title="Undo ⌘Z">
            <Icon.undo />
          </button>
          <button class="icon" disabled={!store.future.length} onClick={() => store.redo()} aria-label="Redo" title="Redo ⇧⌘Z">
            <Icon.redo />
          </button>
          <button class="icon ab" data-live={side ?? ''} onClick={(e) => (e.altKey ? store.clearAB() : store.flip())} aria-label={abLabel} title="A/B ⌥A, flip \">
            <b data-side="A" data-on={side === 'A'} data-unsaved={side === 'B' && otherDirty}>A</b>
            <b data-side="B" data-on={side === 'B'} data-unsaved={side === 'A' && otherDirty}>B</b>
          </button>
          <button class="icon" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label="Theme">
            {theme === 'dark' ? <Icon.sun /> : <Icon.moon />}
          </button>
          <button class="icon" onClick={() => setOpenFocus(false)} aria-label="Close" title="⌥T">
            <Icon.close />
          </button>
        </div>
        <div class="body">
          {[...picked].reverse().map(([g, list]) => (
            <div key={g} class="picked" onMouseEnter={() => setFocus(g)}>
              <div class="group">
                <span>{g}</span>
                <button class="icon sm" onClick={() => (dropPick(store, g), focus === g && setFocus(null))} aria-label={`Let go of ${g}`}>
                  <Icon.close />
                </button>
              </div>
              {list.map((e) => (
                <Row key={e.id} e={e} store={store} root={root} label={e.pick!.prop} />
              ))}
            </div>
          ))}
          {[...groups].map(([g, list]) => (
            <div key={g}>
              {g && <div class="group">{g}</div>}
              {list.map((e) => (
                <Row key={e.id} e={e} store={store} root={root} label={g ? e.id.slice(g.length + 1) : e.id} />
              ))}
            </div>
          ))}
        </div>
        <div class="foot">
          <span class="status">{saving ? 'Saving' : copied ? 'Copied' : dirty.length ? `${dirty.length} change${dirty.length > 1 ? 's' : ''}` : ''}</span>
          {dirty.length > 0 && !standalone && (
            <button class="icon" onClick={() => copyPrompt(promptFor(store.dirty()), setCopied)} aria-label="Copy a prompt for your agent" title="Copy a prompt for your agent">
              <Icon.copy />
            </button>
          )}
          {dirty.length > 0 && (
            <button class="btn ghost" onClick={() => dirty.forEach((e) => store.reset(e.id))}>
              Revert
            </button>
          )}
          {standalone ? (
            <button class="btn" disabled={!dirty.length} onClick={() => copyPrompt(promptFor(store.dirty()), setCopied)} title="Copy a prompt for your agent">
              Copy <kbd>⌘S</kbd>
            </button>
          ) : (
            <button class="btn" disabled={!dirty.length || saving} onClick={save}>
              Save <kbd>⌘S</kbd>
            </button>
          )}
        </div>
      </div>
      {strip && (
        <Strip
          key={strip.key}
          results={strip.results}
          out={!!strip.out}
          narrow={narrow}
          room={narrow ? vw / scale - 24 - 24 : vw / scale - 16 - (16 + panelW) - 28}
          right={narrow ? 12 : 16 + panelW}
          onHeight={setLift}
          onLeave={() => setStrip((d) => (d && d.key === strip.key ? { ...d, out: true } : d))}
          onDone={() => setStrip((d) => (d && d.key === strip.key ? null : d))}
        />
      )}
    </>
  )
}

function copyPrompt(text: string, done: (t: number) => void) {
  const t = Date.now()
  const ok = () => {
    done(t)
    setTimeout(() => done(0), 1600)
  }
  navigator.clipboard?.writeText(text).then(ok, () => {
    // http pages on another host have no clipboard API
    const a = document.createElement('textarea')
    a.value = text
    a.style.cssText = 'position:fixed;opacity:0'
    document.body.appendChild(a)
    a.select()
    document.execCommand('copy')
    a.remove()
    ok()
  })
}

function useViewportWidth() {
  const [w, setW] = useState(() => window.innerWidth)
  useEffect(() => {
    const on = () => setW(window.innerWidth)
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  return w
}

const DIFF_MS = () => (globalThis as any).__MINI_EDITOR_DIFF_MS__ ?? 6000
const base = (f?: string) => (f ? f.split(/[\\/]/).pop()! : '')

/** The save strip: one line per changed call, the new tokens rolling in over the old ones. */
function Strip(p: { results: SaveResult[]; out: boolean; narrow: boolean; room: number; right: number; onHeight: (h: number) => void; onLeave: () => void; onDone: () => void }) {
  const el = useRef<HTMLDivElement>(null)
  const ok = p.results.filter((r) => r.ok)
  const bad = p.results.filter((r) => !r.ok)
  // One line per call, sized in characters to the room beside the file:line column (11px mono is about 6.6 px a character).
  const [ch, setCh] = useState(6.62)
  const locCh = Math.min(p.narrow ? 12 : 18, Math.max(0, ...ok.flatMap((r) => (r.diff ?? []).map((d) => `${base(r.file)}:${d.line}`.length))))
  const room = Math.max(24, Math.floor((p.room - locCh * ch - (p.narrow ? 10 : 14)) / ch) - 1)
  const build = (max: number) =>
    ok.flatMap((r) => (r.diff ?? []).map((d) => ({ r, l: stripLine(d.before, d.after, d.line, max) })).filter((x) => x.l).map((x) => ({ id: x.r.id, file: x.r.file, ...x.l! })))
  let lines = build(room)
  // the context column is shared: the widest context plus the widest code must still fit
  for (let i = 0; i < 3; i++) {
    const over = Math.max(0, ...lines.map((l) => l.pre.length)) + Math.max(0, ...lines.map((l) => l.segs.reduce((n, s) => n + s.text.length, 0))) - room
    if (over <= 0) break
    lines = build(room - over)
  }
  useLayoutEffect(() => {
    const probe = document.createElement('span')
    probe.textContent = '0'.repeat(20)
    probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre'
    el.current?.appendChild(probe)
    const w = probe.getBoundingClientRect().width / 20 / zoomOf(el.current)
    probe.remove()
    if (w > 0 && Math.abs(w - ch) > 0.05) setCh(w)
  }, [])
  const errors = [...new Set(bad.map((r) => calmError(r.error)))]

  // Leave after DIFF_MS; hovering holds it.
  const timer = useRef(0)
  const arm = () => {
    clearTimeout(timer.current)
    timer.current = window.setTimeout(p.onLeave, DIFF_MS())
  }
  useEffect(() => (arm(), () => clearTimeout(timer.current)), [])
  useEffect(() => {
    if (!p.out) return
    // animationend is the normal path; this covers reduced motion and hidden tabs
    const t = setTimeout(p.onDone, 400)
    return () => clearTimeout(t)
  }, [p.out])
  useLayoutEffect(() => {
    const node = el.current
    if (!node) return
    const ro = new ResizeObserver(() => p.onHeight(node.offsetHeight + 8))
    ro.observe(node)
    return () => (ro.disconnect(), p.onHeight(0))
  }, [])

  let k = 0 // stagger index across all rolled characters
  return (
    <div
      ref={el}
      class="strip"
      role="status"
      aria-live="polite"
      data-out={p.out}
      data-narrow={p.narrow}
      data-state={bad.length ? (ok.length ? 'partial' : 'error') : 'ok'}
      style={p.narrow ? undefined : { right: p.right, '--strip-right': `${p.right}px` }}
      onMouseEnter={() => clearTimeout(timer.current)}
      onMouseLeave={() => !p.out && arm()}
      onClick={p.onLeave}
      onAnimationEnd={(e) => p.out && e.target === el.current && p.onDone()}
    >
      {lines.map((l, i) => (
        <div class="sl" key={i} style={{ '--i': i }}>
          <span class="loc" title={`${l.file ?? ''}:${l.line}`}>
            {base(l.file)}:{l.line}
          </span>
          <span class="pre">{l.pre}</span>
          <span class="code">
            {l.segs.map((s, j) =>
              s.t === 'chg' ? (
                <span class="chg" key={j} data-value={s.text} aria-label={s.text} style={{ '--d': `${80 + Math.min(k, 12) * 18}ms` }}>
                  {pairChars(s.old ?? '', s.text).map(([a, b]) =>
                    a === b ? (
                      b
                    ) : (
                      <span class="cell" data-grow={!a} data-shrink={!b} style={{ '--d': `${60 + Math.min(k++, 16) * 22}ms` }}>
                        <span class="col">
                          <i aria-hidden="true">{a || ' '}</i>
                          <i>{b || ' '}</i>
                        </span>
                      </span>
                    ),
                  )}
                </span>
              ) : (
                <span class={s.t} key={j}>
                  {s.text}
                </span>
              ),
            )}
          </span>
        </div>
      ))}
      {ok.length > 0 && !lines.length && (
        <div class="sl">
          <span class="loc">{base(ok[0].file)}</span>
          <span class="pre" />
          <span class="code">Saved</span>
        </div>
      )}
      {errors.length > 0 && (
        <div class="sl err">
          <span class="loc" title={bad.map((r) => r.id).join(', ')}>
            {bad.length === 1 ? bad[0].id : `${bad.length} values`}
          </span>
          <span class="msg">
            <b>Not saved</b> {errors.join('; ')}
          </span>
        </div>
      )}
    </div>
  )
}

function Row({ e, store, root, label }: { e: Entry; store: Store; root: HTMLElement; label: string }) {
  const value = plain(e.value)
  const isOpen = store.selected === e.id
  const dirty = !store.isClean(e)
  const set = (v: any) => store.set(e.id, v)
  const begin = () => store.begin(e.id)
  const end = () => store.end()
  const reset = () => store.reset(e.id)
  // Double-click the label to reset; a hidden button gives the action a name for keyboards and screen readers.
  const resetBtn = dirty && (
    <button class="sr" onClick={reset}>
      Reset {label}
    </button>
  )

  if (e.kind === 'number') {
    return (
      <div class="row" data-kind="number" data-id={e.id}>
        <Bar head label={label} labelTitle={e.loc} onLabelDblClick={reset} value={value} min={e.opts.min} max={e.opts.max} step={e.opts.step} suffix={e.opts.unit} onBegin={begin} onEnd={end} onChange={set} ticks>
          <span class="dot" data-on={dirty} />
        </Bar>
        {resetBtn}
      </div>
    )
  }
  if (e.kind === 'boolean') {
    return (
      <div class="row" data-kind="boolean" data-id={e.id}>
        <div class="rowhead" onClick={(ev) => ev.detail < 2 && set(!value)}>
          <span class="dot" data-on={dirty} />
          <span class="label" title={e.loc} onDblClick={reset}>
            {label}
          </span>
          <Seg value={value ? 'on' : 'off'} options={[['off', 'Off'], ['on', 'On']]} onChange={(v) => set(v === 'on')} />
        </div>
        {resetBtn}
      </div>
    )
  }
  const Editor = EDITORS[e.kind] ?? JsonEditor
  return (
    <div class="row" data-open={isOpen} data-kind={e.kind} data-id={e.id}>
      <div
        class="rowhead"
        role="button"
        tabIndex={0}
        aria-expanded={isOpen}
        onClick={(ev) => ev.detail < 2 && store.select(isOpen ? null : e.id, 0)}
        onKeyDown={(ev) => {
          if (ev.key !== 'Enter' && ev.key !== ' ') return
          ev.preventDefault()
          store.select(isOpen ? null : e.id, 0)
        }}
      >
        <span class="dot" data-on={dirty} />
        <span class="label" title={e.loc} onDblClick={reset}>
          {label}
        </span>
        <Preview e={e} value={value} />
      </div>
      {resetBtn}
      <div class="drawer">
        <div>
          {isOpen && (
            <div class="ed">
              <Editor entry={e} store={store} value={value} set={set} begin={begin} end={end} root={root} />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

const n2 = (v: number) => String(Number(v.toFixed(2)))

function Preview({ e, value }: { e: Entry; value: any }) {
  const W = 30, H = 16
  switch (e.kind) {
    case 'bezier': {
      let d = ''
      for (let i = 0; i <= 20; i++) d += `${i ? 'L' : 'M'}${(i / 20) * W},${H - 2 - bezierAt(value, i / 20) * (H - 4)}`
      return (
        <>
          <span class="val mono">{value.map(n2).join(' ')}</span>
          <svg class="prev" width={W} height={H}><path d={d} fill="none" stroke="currentColor" stroke-width="1.25" /></svg>
        </>
      )
    }
    case 'spring': {
      const T = settleTime(value)
      let d = ''
      for (let i = 0; i <= 24; i++) d += `${i ? 'L' : 'M'}${(i / 24) * W},${H - 3 - springAt(value, (i / 24) * T) * (H - 7)}`
      return (
        <>
          <span class="val mono">{Math.round(value.stiffness)}/{n2(value.damping)}</span>
          <svg class="prev" width={W} height={H}><path d={d} fill="none" stroke="currentColor" stroke-width="1.25" /></svg>
        </>
      )
    }
    case 'color':
      return (
        <>
          <span class="val mono">{value.length > 18 ? value.slice(0, 17) + '…' : value}</span>
          <span class="prev" style={{ width: 14, height: 14, borderRadius: 4, background: value, boxShadow: 'inset 0 0 0 1px var(--line-hi)' }} />
        </>
      )
    case 'shadow': {
      const ls = parseShadow(value) ?? []
      const l = ls[0]
      return (
        <>
          <span class="val mono">{l ? `${n2(l.x)} ${n2(l.y)} ${n2(l.blur)}${ls.length > 1 ? ` +${ls.length - 1}` : ''}` : ''}</span>
          <span class="prev shmini" style={{ boxShadow: ls.map((s) => `${s.inset ? 'inset ' : ''}${s.x / 4}px ${s.y / 4}px ${s.blur / 4}px ${s.spread / 4}px ${s.color}`).join(', ') }} />
        </>
      )
    }
    case 'gradient':
      return <span class="prev" style={{ width: 44, height: 14, borderRadius: 4, background: value, boxShadow: 'inset 0 0 0 1px var(--line-hi)' }} />
    case 'path': {
      const pts: number[][] = value
      const is2d = pts[0].length === 2
      const sampled: number[][] = []
      const tmp = { point: [0, 0, 0], tangent: [0, 0, 0] }
      for (let i = 0; i <= 40; i++) sampled.push(samplePath(pts as Vec[], i / 40, tmp).point.slice())
      // 2D: x/y. 3D: an oblique view.
      const proj = sampled.map((p) => (is2d ? [p[0], p[1]] : [p[0] + p[2] * 0.45, -p[1] + p[2] * 0.25]))
      const xs = proj.map((p) => p[0]), ys = proj.map((p) => p[1])
      const minx = Math.min(...xs), maxx = Math.max(...xs), miny = Math.min(...ys), maxy = Math.max(...ys)
      const k = Math.min((W - 2) / (maxx - minx || 1), (H - 2) / (maxy - miny || 1))
      const d = proj.map((p, i) => `${i ? 'L' : 'M'}${1 + (p[0] - minx) * k},${1 + (p[1] - miny) * k}`).join('')
      return (
        <>
          <span class="val mono">{pts.length} pts</span>
          <svg class="prev" width={W} height={H}><path d={d} fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" /></svg>
        </>
      )
    }
    case 'vec2':
    case 'vec3':
      return <span class="val mono">{value.map(n2).join(', ')}</span>
    case 'box':
      return <span class="val mono">{boxSize(value)}</span>
    case 'transform':
      return <span class="val mono">{value.position.map(n2).join(', ')}</span>
    case 'camera':
      return <span class="val mono">fov {n2(value.fov)}</span>
    case 'uniforms':
      return <span class="val mono">{Object.keys(value).length}</span>
    case 'string':
      return <span class="val mono">{String(value).slice(0, 18)}</span>
  }
  return null
}

export { useDrag }
