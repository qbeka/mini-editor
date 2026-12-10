// The remote panel page served by the sidecar: mirrors the values of a connected device.
import { Store } from './store'
import { mount } from './overlay/index'
import { forgetEndpoint, resolveEndpoint, tokenFor } from './endpoint'

const store = new Store()
store.endpoint = location.origin + '/__mini-editor'
let ws: WebSocket | null = null
store.remote = (m) => ws?.readyState === 1 && ws.send(JSON.stringify(m))
store.onSaved = (e) => ws?.readyState === 1 && ws.send(JSON.stringify({ t: 'saved', id: e.id, value: e.saved }))
;(globalThis as any).__MINI_EDITOR__ = store

async function connect() {
  // Same origin as the sidecar, so /ping hands this page the session token the WebSocket asks for.
  let token = ''
  try {
    token = tokenFor(await resolveEndpoint(store.endpoint)) ?? ''
  } catch {}
  ws = new WebSocket(location.origin.replace(/^http/, 'ws') + '/__mini-editor/ws?role=panel&token=' + encodeURIComponent(token))
  ws.onmessage = (ev) => {
    const m = JSON.parse(String(ev.data))
    if (m.t === 'hello') m.entries.forEach((e: any) => store.mirror(e))
    if (m.t === 'register') store.mirror(m.entry)
    if (m.t === 'set') store.set(m.id, m.value, true)
    document.getElementById('empty')?.remove()
  }
  ws.onclose = () => {
    forgetEndpoint(store.endpoint)
    setTimeout(() => void connect(), 1000)
  }
}
void connect()
mount(store, { remote: true })
