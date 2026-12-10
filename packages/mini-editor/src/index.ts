// Production entry. tune() is the identity; the build plugins also strip the call.
import type { TuneOptions } from './values'
export * from './values'

export function tune<T>(_id: string, value: T, _opts?: TuneOptions): T {
  return value
}

/** Brings up the editor in development. A no-op in production. */
export function start() {}

/** Listen to changes of one value. A no-op in production. */
tune.on = (_id: string, _fn: (v: any) => void) => () => {}
