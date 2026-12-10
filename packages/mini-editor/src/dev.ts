// Development entry for the web: the overlay loads lazily on the first tune() call.
import { setBoot } from './runtime'
export * from './values'
export { tune, getStore, start } from './runtime'

setBoot((store) => {
  if (typeof document === 'undefined' || (globalThis as any).__MINI_EDITOR_NO_OVERLAY__) return
  setTimeout(() => {
    import('./overlay/index').then((m) => m.mount(store))
  }, 0)
})
