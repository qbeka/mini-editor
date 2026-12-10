// One React root per page, reused when HMR re-runs an entry, so a hand edit to tuned.ts never
// creates a second root on the same container (React would warn and the tab would stall).
import { createRoot, type Root } from 'react-dom/client'
import type { ReactNode } from 'react'

export function mountOnce(node: ReactNode) {
  const el = document.getElementById('root')!
  const w = window as unknown as { __demoRoot?: Root }
  w.__demoRoot ??= createRoot(el)
  w.__demoRoot.render(node)
}
