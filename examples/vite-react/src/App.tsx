import { useState } from 'react'
import { tune, spring, bezier, box } from '@qbeka/mini-editor'
import { useSpring } from './useSpring'

export function App() {
  const hero = tune('hero.box', box({ width: 420, padding: 28, borderRadius: 20 }))
  const bg = tune('hero.bg', 'linear-gradient(in oklab 135deg, #f6d5c8 0%, #c9d8f0 100%)')
  const accent = tune('hero.accent', '#2563eb')
  const press = tune('button.spring', spring({ stiffness: 300, damping: 30 }))
  const ease = tune('button.ease', bezier(0.2, 0.8, 0.2, 1))
  const radius = tune('button.radius', 10, { min: 0, max: 20, step: 1 })
  const [on, setOn] = useState(false)
  const scale = useSpring(on ? 1.08 : 1, press)
  return (
    <main>
      <div className="hero" data-tune="hero.box" style={{ ...hero, background: bg }}>
        <h1>Vite + React</h1>
        <p>Every value here is tunable.</p>
        <div className="row">
          <button className="btn" style={{ borderRadius: radius, transform: `scale(${scale})` }} onClick={() => setOn((v) => !v)}>
            Press
          </button>
          <div className="chip" style={{ background: accent, transition: `transform 600ms ${ease}`, transform: on ? 'translateX(80px)' : 'none' }} />
        </div>
      </div>
    </main>
  )
}
