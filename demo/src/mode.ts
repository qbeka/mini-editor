// Imported first: the compare view hides the overlay, the film shows it and saves dry.
const p = new URLSearchParams(location.search)
export const FILM_MODE = p.get('film') === '1'
if (!FILM_MODE) (globalThis as any).__MINI_EDITOR_NO_OVERLAY__ = true
else {
  ;(globalThis as any).__MINI_EDITOR_DRY__ = true
  ;(globalThis as any).__MINI_EDITOR_DIFF_MS__ = 60000
  // the overlay at 1.5x so its text reads in a 1920 frame
  ;(globalThis as any).__MINI_EDITOR_SCALE__ = 1.5
  try {
    sessionStorage.clear()
    localStorage.setItem('mini-editor:theme', 'light')
  } catch {}
}
