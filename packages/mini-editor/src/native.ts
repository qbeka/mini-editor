// Development entry for React Native: no DOM, so values stream to the panel served by the sidecar.
import { setBoot } from './runtime'
import type { Store } from './store'
import { forgetEndpoint, resolveEndpoint, tokenFor } from './endpoint'
export * from './values'
export { tune, getStore, start } from './runtime'

setBoot((store) => connectRemote(store))

function connectRemote(store: Store) {
  const wsUrl = (base: string) => {
    // The token comes from /ping on a simulator, or from the bundle on a phone (devices mode).
    const token = tokenFor(base)
    return base.replace(/^http/, 'ws') + '/ws?role=app' + (token ? '&token=' + encodeURIComponent(token) : '')
  }
  let url = wsUrl(store.endpoint)
  let ws: WebSocket | null = null
  const hello = () => JSON.stringify({ t: 'hello', entries: store.order.map((id) => store.wire(store.entries.get(id)!)) })
  store.remote = (m) => {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(m))
  }
  const open = async () => {
    // The sidecar may have moved to a later port; ping for this project's root id before connecting.
    try {
      url = wsUrl(await resolveEndpoint(store.endpoint, (globalThis as any).__MINI_EDITOR_ROOT_ID__))
    } catch {}
    ws = new WebSocket(url)
    ws.onopen = () => ws!.send(hello())
    ws.onmessage = (ev) => {
      const m = JSON.parse(String(ev.data))
      if (m.t === 'set') store.set(m.id, m.value, true)
      if (m.t === 'saved') {
        const e = store.entries.get(m.id)
        if (e) e.saved = m.value
      }
      if (m.t === 'sync') ws!.send(hello())
    }
    ws.onclose = () => {
      forgetEndpoint(store.endpoint)
      setTimeout(() => void open(), 1500)
    }
    ws.onerror = () => {}
  }
  void open()
}
