import { render } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import type { Store } from '../store'
import { App } from './app'
import { css } from './styles'

type Theme = 'light' | 'dark'

function Root({ store, root, remote }: { store: Store; root: HTMLElement; remote?: boolean }) {
  const media = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-color-scheme: dark)') : null
  const [theme, setThemeState] = useState<Theme>(() => {
    const saved = (() => {
      try {
        return localStorage.getItem('mini-editor:theme')
      } catch {
        return null
      }
    })()
    return saved === 'light' || saved === 'dark' ? saved : media?.matches ? 'dark' : 'light'
  })
  useEffect(() => {
    root.setAttribute('data-theme', theme)
  }, [theme])
  const setTheme = (t: Theme) => {
    try {
      localStorage.setItem('mini-editor:theme', t)
    } catch {}
    setThemeState(t)
  }
  return <App store={store} root={root} theme={theme} setTheme={setTheme} remote={remote} />
}

/** Mount the overlay into a shadow root so page styles cannot reach it. */
export function mount(store: Store, o: { remote?: boolean } = {}) {
  if ((globalThis as any).__MINI_EDITOR_MOUNTED__) return
  ;(globalThis as any).__MINI_EDITOR_MOUNTED__ = true
  const host = document.createElement('mini-editor')
  host.style.cssText = 'position:fixed;inset:auto;z-index:2147483000;'
  // Scale the overlay chrome, e.g. 1.5 for a film. The --me-scale property on the host does the same.
  const scale = Number((globalThis as any).__MINI_EDITOR_SCALE__)
  if (scale > 0 && Number.isFinite(scale)) host.style.setProperty('--me-scale', String(scale))
  document.documentElement.appendChild(host)
  const shadow = host.attachShadow({ mode: 'open' })
  const style = document.createElement('style')
  style.textContent = css
  shadow.appendChild(style)
  const root = document.createElement('div')
  root.className = 'me'
  shadow.appendChild(root)
  render(<Root store={store} root={root} remote={o.remote} />, root)
  return host
}
