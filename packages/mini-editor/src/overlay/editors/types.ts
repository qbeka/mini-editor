import type { Entry, Store } from '../../store'

export interface EditorProps {
  entry: Entry
  store: Store
  /** Plain copy of the current value. */
  value: any
  set: (v: any) => void
  begin: () => void
  end: () => void
  /** Root element of the overlay, for reading theme colours. */
  root: HTMLElement
}
