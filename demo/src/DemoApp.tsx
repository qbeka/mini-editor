// /demo/: drag-to-compare, and ?film=1, the scripted film.
import { useEffect, useRef, useState } from 'react'
import { Carousel } from './scene/Carousel'
import { Card, type CardHandle } from './scene/Card'
import { CodeCard } from './CodeCard'
import { useCard, useCarousel } from './tuned'
import { BEFORE } from './before'
import { onTick, release } from './clock'
import afterSrc from './tuned.ts?raw'
import beforeSrc from './code/tuned.before.ts.txt?raw'
import { runFilm, CUT_BEFORE } from './film'
import { useSceneEdit } from '@qbeka/mini-editor/r3f'
import { SourceCard } from './SourceCard'

function useFontsReady() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    Promise.all([document.fonts.load('700 100px "Inter Variable"'), document.fonts.load('400 12px "Geist Mono"')]).then(() => setReady(true))
  }, [])
  return ready
}

/** Drag-to-compare: the left of the divider is the stiff default, the right is the tuned take. */
export function Compare() {
  const after = { carousel: useCarousel(), card: useCard() }
  const ready = useFontsReady()
  const [x, setX] = useState(0.5)
  const dragging = useRef(false)
  const cardA = useRef<CardHandle>(null)
  const cardB = useRef<CardHandle>(null)
  // Both cards replay together on a fixed beat so the springs can be compared.
  useEffect(() => {
    let next = 600
    return onTick((t) => {
      if (t >= next) {
        cardA.current?.play()
        cardB.current?.play()
        next += 2600
      }
    })
  }, [])
  useEffect(() => {
    const move = (e: PointerEvent) => dragging.current && setX(Math.min(0.98, Math.max(0.02, e.clientX / innerWidth)))
    const up = () => (dragging.current = false)
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
    return () => (removeEventListener('pointermove', move), removeEventListener('pointerup', up))
  }, [])
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowLeft') setX((v) => Math.max(0.02, v - 0.05))
    if (e.key === 'ArrowRight') setX((v) => Math.min(0.98, v + 0.05))
  }
  return (
    <div className="stage" onPointerDown={(e) => ((dragging.current = true), setX(e.clientX / innerWidth))}>
      <div className="layer">
        {ready && <Carousel v={after.carousel} />}
        <Card ref={cardB} v={after.card} count={after.carousel.count} />
        <div className="side right">After</div>
      </div>
      <div className="layer before" style={{ clipPath: `inset(0 ${(1 - x) * 100}% 0 0)` }}>
        {ready && <Carousel v={BEFORE.carousel} />}
        <Card ref={cardA} v={BEFORE.card} count={BEFORE.carousel.count} />
        <div className="side left">Before</div>
      </div>
      <div className="brand">mini-editor</div>
      <CodeCard before={beforeSrc} after={afterSrc} side="after" animate />
      <div className="divider" style={{ left: `${x * 100}%` }}>
        <button className="handle" aria-label="Compare" onKeyDown={onKey}>
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M6 4 2.5 8 6 12M10 4l3.5 4L10 12" /></svg>
        </button>
      </div>
    </div>
  )
}

/** ?film=1: the live tool, scripted. Ends on a hard cut to the before/after split. */
export function Film() {
  const carousel = useCarousel()
  const card = useCard()
  const ready = useFontsReady()
  const cardRef = useRef<CardHandle>(null)
  const beforeRef = useRef<CardHandle>(null)
  const [cut, setCut] = useState(false)
  const editing = useSceneEdit() !== null
  const [saved, setSaved] = useState<null | { before: number[][]; after: number[][] }>(null)
  useEffect(() => {
    if (!ready) return
    // wait for the carousel's first drawn frame, then start the script and the clock together
    let raf = 0
    const wait = () => {
      if ((window as any).__carouselDrawn) {
        runFilm({ card: cardRef, beforeSrc, onCut: () => setCut(true), onSaved: (before, after) => setSaved({ before, after }) })
        requestAnimationFrame(() => requestAnimationFrame(release))
      } else raf = requestAnimationFrame(wait)
    }
    wait()
    return () => cancelAnimationFrame(raf)
  }, [ready])
  useEffect(() => {
    if (!cut) return
    let next = 0
    return onTick((t) => {
      if (!next) next = t + 120
      if (t >= next) {
        cardRef.current?.play()
        beforeRef.current?.play()
        next += 2600
      }
    })
  }, [cut])
  return (
    <div className={`stage film${cut ? ' cut' : ''}${editing ? ' editing' : ''}`}>
      <div className="layer">
        {ready && <Carousel v={carousel} editable={!cut} />}
        <Card ref={cardRef} v={card} count={carousel.count} />
        {cut && <div className="side right">After</div>}
      </div>
      {cut && (
        <div className="layer before" style={{ clipPath: 'inset(0 50% 0 0)' }}>
          <Carousel v={{ ...BEFORE.carousel, camera: CUT_BEFORE as any }} />
          <Card ref={beforeRef} v={BEFORE.card} count={BEFORE.carousel.count} />
          <div className="side left">Before</div>
        </div>
      )}
      <div className="brand">mini-editor</div>
      {cut && <div className="divider" style={{ left: '50%' }} />}
      {saved && <SourceCard before={saved.before} after={saved.after} />}
    </div>
  )
}
