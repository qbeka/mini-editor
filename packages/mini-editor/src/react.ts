// Dev-only hook. The dev transform rewrites tune() calls at the top level of components to this,
// so React (and R3F) re-render with a fresh copy when the value changes.
import { useCallback, useSyncExternalStore } from 'react'
import { getStore } from './runtime'
import type { TuneOptions } from './values'

export function useTune<T>(id: string, value: T, opts?: TuneOptions, loc?: string): T {
  const store = getStore()
  const entry = store.read(id, value, opts, loc)
  const sub = useCallback((fn: () => void) => store.on(id, fn), [store, id])
  const get = useCallback(() => store.entries.get(id)!.snapshot, [store, id])
  useSyncExternalStore(sub, get, get)
  return entry.snapshot
}
