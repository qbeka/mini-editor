// Stands in for a React Native app: runs mini-editor's native runtime in Node (global WebSocket, no DOM).
// Usage: node native-app.mjs <path to dist/native.js> <endpoint>
// Prints one JSON line per event; reads "dump" and "set <id> <json>" lines on stdin.
import readline from 'node:readline'
import { pathToFileURL } from 'node:url'

const [nativePath, endpoint] = process.argv.slice(2)
Object.defineProperty(globalThis, 'navigator', { value: { product: 'ReactNative' }, configurable: true })
globalThis.__MINI_EDITOR_ENDPOINT__ = endpoint
if (typeof document !== 'undefined') throw new Error('expected no DOM')

const { tune, spring, getStore } = await import(pathToFileURL(nativePath).href)
const out = (m) => process.stdout.write(JSON.stringify(m) + '\n')

// The same calls the dev transform produces for examples/expo/App.tsx (id, value, opts, call-site hint).
const values = {
  'card.spring': tune('card.spring', spring({ stiffness: 300, damping: 30 }), undefined, 'App.tsx:7'),
  'card.radius': tune('card.radius', 12, { min: 0, max: 32 }, 'App.tsx:8'),
  'card.tint': tune('card.tint', '#f4f1ea', undefined, 'App.tsx:9'),
}
for (const id of Object.keys(values)) tune.on(id, (v) => out({ t: 'change', id, value: JSON.parse(JSON.stringify(v)) }))

const dump = () => {
  const s = getStore()
  out({ t: 'dump', entries: Object.fromEntries(s.order.map((id) => [id, { value: s.entries.get(id).value, saved: s.entries.get(id).saved }])) })
}
readline.createInterface({ input: process.stdin }).on('line', (l) => {
  const [cmd, id, ...rest] = l.trim().split(' ')
  if (cmd === 'dump') dump()
  if (cmd === 'set') getStore().set(id, JSON.parse(rest.join(' ')))
})
out({ t: 'ready', ids: Object.keys(values) })
