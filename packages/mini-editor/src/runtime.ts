// Shared dev runtime: the store singleton and tune(). Each platform entry supplies how to boot the UI.
import { Store } from './store'
import type { TuneOptions } from './values'

const g = globalThis as any

export function getStore(): Store {
  if (!g.__MINI_EDITOR__) {
    const store = new Store(() => {
      if (g.__MINI_EDITOR_ENDPOINT__) store.endpoint = g.__MINI_EDITOR_ENDPOINT__
      g.__MINI_EDITOR_BOOT__?.(store)
    })
    g.__MINI_EDITOR__ = store
  }
  return g.__MINI_EDITOR__
}

export function setBoot(fn: (s: Store) => void) {
  if (!g.__MINI_EDITOR_BOOT__) g.__MINI_EDITOR_BOOT__ = fn
}

/**
 * Wrap a hard to tune value. In dev it gets an editor and Save writes the new literal back here.
 * In production builds the call compiles away to the literal.
 */
export function tune<T>(id: string, value: T, opts?: TuneOptions, loc?: string): T {
  return getStore().read(id, value, opts, loc).value
}

/** Bring up the editor before any tune() call. The dev server plugins call it on every page. */
export function start() {
  getStore().wake()
}

/** Listen to changes of one value (imperative code, canvases, shaders). */
tune.on = (id: string, fn: (v: any) => void) => getStore().on(id, fn)
