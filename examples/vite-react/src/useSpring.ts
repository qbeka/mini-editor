import { useEffect, useRef, useState } from 'react'
import type { Spring } from '@qbeka/mini-editor'

/** Tiny spring follower for the demo (Motion would take the same spring object). */
export function useSpring(target: number, s: Spring) {
  const [v, setV] = useState(target)
  const st = useRef({ x: target, vel: 0 })
  const cfg = useRef(s)
  cfg.current = s
  useEffect(() => {
    let raf = 0, last = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000) / 4
      last = now
      for (let i = 0; i < 4; i++) {
        const a = (-cfg.current.stiffness * (st.current.x - target) - cfg.current.damping * st.current.vel) / cfg.current.mass
        st.current.vel += a * dt
        st.current.x += st.current.vel * dt
      }
      setV(st.current.x)
      if (Math.abs(st.current.x - target) > 1e-4 || Math.abs(st.current.vel) > 1e-4) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target])
  return v
}
