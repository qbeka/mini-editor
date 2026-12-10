// Every way the review (r2, defect 1) got a file written without permission, and the shapes a save may carry.
// The save server answers only loopback Hosts, allowed Origins and requests with the session token, and writes
// only well formed values into files inside the root that hold the id.
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import WebSocket from 'ws'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createHandler } from '../src/server/handler'
import { remoteHostsIn, rootId } from '../src/server/guard'
import { serve } from '../src/cli/serve'
import { miniEditor } from '../src/vite'
import { createLogger, createServer } from 'vite'
import { lanAddress, startSidecar } from '../src/server/sidecar'
import { tcpOpen } from '../src/server/ports'
import { devTransform } from '../src/server/transform'

const SOURCE = `import { tune, spring, bezier, path, box, transform, camera, uniforms } from '@qbeka/mini-editor'
export const radius = tune('card.radius', 12)
export const s = tune('card.spring', spring({ stiffness: 300, damping: 30 }))
export const e = tune('card.ease', bezier(0.16, 1, 0.3, 1))
export const tint = tune('card.tint', '#f4f1ea')
export const bg = tune('card.bg', 'linear-gradient(90deg, #fff, #000)')
export const label = tune('card.label', 'Hello')
export const sh = tune('card.shadow', '0 8px 24px rgba(0, 0, 0, 0.12)')
export const off = tune('card.offset', [0, 1])
export const p2 = tune('card.path', path([[0, 0], [10, 20, 4, 0], [30, 5]]))
export const p3 = tune('scene.path', path([[0, 0, 0], [1, 2, 3, 0.5, 0, 0]]))
export const b = tune('card.box', box({ width: 456, padding: [8, 12], borderRadius: 20 }))
export const t = tune('mesh.t', transform({ position: [0, 1, 0] }))
export const c = tune('scene.cam', camera({ fov: 40 }))
export const u = tune('fx.u', uniforms({ uTime: 0, uColor: [1, 0, 0] }))
`

let root = ''
let outside = ''
let token = ''
let server: http.Server
let port = 0
const file = () => path.join(root, 'src/card.ts')
const read = () => fs.readFileSync(file(), 'utf8')

function listen(handler: ReturnType<typeof createHandler>) {
  return new Promise<http.Server>((resolve) => {
    const s = http.createServer((req, res) => void handler(req, res))
    s.listen(0, '127.0.0.1', () => resolve(s))
  })
}

interface Reply { status: number; headers: http.IncomingHttpHeaders; body: any; text: string }
/** Raw HTTP so the test can send any Host and Origin (fetch cannot set Host). */
function send(p: number, route: string, o: { method?: string; headers?: Record<string, string>; body?: any; host?: string; address?: string } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const data = o.body === undefined ? undefined : typeof o.body === 'string' ? o.body : JSON.stringify(o.body)
    const r = http.request({ host: o.address ?? '127.0.0.1', port: p, path: '/__mini-editor' + route, method: o.method ?? (data ? 'POST' : 'GET'), headers: { host: o.host ?? `localhost:${p}`, ...(data ? { 'content-type': 'application/json' } : {}), ...o.headers } }, (res) => {
      let text = ''
      res.on('data', (c) => (text += c))
      res.on('end', () => {
        let body: any = null
        try {
          body = JSON.parse(text)
        } catch {}
        resolve({ status: res.statusCode!, headers: res.headers, body, text })
      })
    })
    r.on('error', reject)
    if (data) r.write(data)
    r.end()
  })
}

const save = (body: any, headers: Record<string, string> = { 'x-mini-editor-token': token }, o: { host?: string; p?: number; address?: string } = {}) =>
  send(o.p ?? port, '/save', { body, headers, host: o.host, address: o.address })

beforeAll(async () => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mini-editor-sec-')))
  outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mini-editor-outside-')))
  fs.mkdirSync(path.join(root, 'src'))
  server = await listen(createHandler({ root, origins: 'same', token: 'test-token-0123456789abcdef' }))
  port = (server.address() as AddressInfo).port
  token = (await send(port, '/ping')).body.token
})
afterAll(() => server?.close())
beforeEach(() => fs.writeFileSync(file(), SOURCE))

describe('who may save (Vite and serve: same origin only)', () => {
  it('/ping gives this machine the token and an id instead of the root path', async () => {
    const r = await send(port, '/ping')
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ ok: true, mini: true, id: rootId(root), token: 'test-token-0123456789abcdef' })
    expect(r.text).not.toContain(root)
    expect(r.headers['x-content-type-options']).toBe('nosniff')
  })

  it('refuses a foreign Origin, with no CORS header at all', async () => {
    for (const route of ['/ping', '/save']) {
      const r = await send(port, route, { headers: { origin: 'https://evil.example', 'x-mini-editor-token': token }, body: route === '/save' ? { id: 'card.radius', kind: 'number', value: 31 } : undefined })
      expect(r.status).toBe(403)
      expect(r.body).toMatchObject({ ok: false, code: 'origin' })
      expect(r.headers['access-control-allow-origin']).toBeUndefined()
    }
    expect(read()).toBe(SOURCE)
  })

  it('preflight: no wildcard, only the allowed origin echoed', async () => {
    const evil = await send(port, '/save', { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } })
    expect(evil.status).toBe(403)
    expect(evil.headers['access-control-allow-origin']).toBeUndefined()
    const own = `http://localhost:${port}`
    const ok = await send(port, '/save', { method: 'OPTIONS', headers: { origin: own, 'access-control-request-method': 'POST' } })
    expect(ok.status).toBe(204)
    expect(ok.headers['access-control-allow-origin']).toBe(own)
    expect(ok.headers['access-control-allow-headers']).toContain('x-mini-editor-token')
    expect(JSON.stringify(ok.headers)).not.toContain('"*"')
  })

  it('same-origin servers refuse other localhost ports too', async () => {
    const r = await save({ id: 'card.radius', kind: 'number', value: 31 }, { origin: 'http://localhost:1', 'x-mini-editor-token': token })
    expect(r.status).toBe(403)
    expect(read()).toBe(SOURCE)
  })

  it('refuses a missing or wrong token', async () => {
    const none = await save({ id: 'card.radius', kind: 'number', value: 31 }, {})
    expect(none.status).toBe(403)
    expect(none.body).toEqual({ ok: false, code: 'token', error: 'This page has an old editor session. Reload it and save again.' })
    const wrong = await save({ id: 'card.radius', kind: 'number', value: 31 }, { 'x-mini-editor-token': 'nope' })
    expect(wrong.status).toBe(403)
    expect(read()).toBe(SOURCE)
  })

  it('refuses a non-loopback Host (DNS rebinding), even with the token', async () => {
    for (const host of [`evil.example:${port}`, `192.168.1.218:${port}`, 'localhost.evil.example']) {
      const r = await save({ id: 'card.radius', kind: 'number', value: 31 }, { 'x-mini-editor-token': token }, { host })
      expect(r.status, host).toBe(403)
      expect(r.body.code).toBe('host')
      expect((await send(port, '/ping', { host })).body.token).toBeUndefined()
    }
    expect(read()).toBe(SOURCE)
  })

  it('a cross-site load without Origin (a <script src>) gets no token', async () => {
    const r = await send(port, '/ping', { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' } })
    expect(r.body.token).toBeUndefined()
  })

  it('saves with the token, from the page itself', async () => {
    const r = await save({ id: 'card.radius', kind: 'number', value: 31 }, { origin: `http://localhost:${port}`, 'x-mini-editor-token': token })
    expect(r.status).toBe(200)
    expect(r.headers['access-control-allow-origin']).toBe(`http://localhost:${port}`)
    expect(read()).toBe(SOURCE.replace("tune('card.radius', 12)", "tune('card.radius', 31)"))
  })

  it('refuses a body over 1 MB', async () => {
    const r = await save({ id: 'card.label', kind: 'string', value: 'x'.repeat(1_100_000) })
    expect(r.status).toBe(413)
    expect(read()).toBe(SOURCE)
  })
})

describe('where a save may write', () => {
  it('refuses a call-site hint that leaves the root', async () => {
    fs.writeFileSync(path.join(outside, 'x.ts'), `tune('card.radius', 12)\n`)
    for (const loc of ['../x.ts:1', `../${path.basename(outside)}/x.ts:1`, path.join(outside, 'x.ts') + ':1', 'src/../../x.ts']) {
      const r = await save({ id: 'card.radius', kind: 'number', value: 31, loc })
      expect(r.status, loc).toBe(400)
      expect(r.body.error).toBe('That file is outside the project root. Set the root option to include it.')
    }
    expect(fs.readFileSync(path.join(outside, 'x.ts'), 'utf8')).toBe(`tune('card.radius', 12)\n`)
    expect(read()).toBe(SOURCE)
  })

  it('never follows a symlink out of the root', async () => {
    const target = path.join(outside, 'secret.ts')
    fs.writeFileSync(target, `tune('linked.value', 1)\n`)
    fs.symlinkSync(target, path.join(root, 'src/linked.ts'))
    try {
      // Found by scanning: symlinks are skipped.
      expect((await save({ id: 'linked.value', kind: 'number', value: 2 })).status).toBe(404)
      // Named by the hint: the real path is outside, so it is refused.
      const r = await save({ id: 'linked.value', kind: 'number', value: 2, loc: 'src/linked.ts:1' })
      expect(r.status).toBe(403)
      expect(fs.readFileSync(target, 'utf8')).toBe(`tune('linked.value', 1)\n`)
    } finally {
      fs.rmSync(path.join(root, 'src/linked.ts'))
    }
  })

  it('writes only source files', async () => {
    fs.writeFileSync(path.join(root, 'notes.txt'), `tune('notes.n', 1)\n`)
    const r = await save({ id: 'notes.n', kind: 'number', value: 2, loc: 'notes.txt:1' })
    expect(r.status).toBe(403)
    expect(fs.readFileSync(path.join(root, 'notes.txt'), 'utf8')).toBe(`tune('notes.n', 1)\n`)
    fs.rmSync(path.join(root, 'notes.txt'))
  })

  it('a file that does not hold the id is never written', async () => {
    const other = path.join(root, 'src/other.ts')
    fs.writeFileSync(other, `export const x = 1\n`)
    // The hint names a file without the call: the save goes to the file that has it.
    const r = await save({ id: 'card.radius', kind: 'number', value: 31, loc: 'src/other.ts:1' })
    expect(r.body.file).toBe(path.join('src', 'card.ts'))
    expect(fs.readFileSync(other, 'utf8')).toBe(`export const x = 1\n`)
    // An id no file holds.
    const none = await save({ id: 'nobody.has.this', kind: 'number', value: 1, loc: 'src/other.ts:1' })
    expect(none.status).toBe(404)
    expect(none.body.error).toBe('Could not find tune("nobody.has.this") in this project.')
    expect(fs.readFileSync(other, 'utf8')).toBe(`export const x = 1\n`)
    fs.rmSync(other)
  })
})

describe('value shapes', () => {
  it("refuses the reviewer's spring payload", async () => {
    const r = await save({ id: 'card.spring', kind: 'spring', value: { stiffness: '1 })); console.log(1); (({ a: 1', damping: 30 } })
    expect(r.status).toBe(400)
    expect(r.body.error).toBe('"card.spring" needs a spring with finite stiffness, damping and mass.')
    expect(read()).toBe(SOURCE)
  })

  const bad: [string, string, any, RegExp][] = [
    ['card.radius', 'number', '12', /finite number/],
    ['card.radius', 'number', null, /finite number/],
    ['card.radius', 'spring', { type: 'spring', stiffness: 1, damping: 1, mass: 1 }, /is a number in source, not a spring/],
    ['card.spring', 'spring', { type: 'spring', stiffness: 300, damping: 30 }, /finite stiffness, damping and mass/],
    ['card.spring', 'spring', { type: 'spring', stiffness: 300, damping: 30, mass: 1, extra: 1 }, /spring/],
    ['card.ease', 'bezier', [0.1, 0.2, 0.3], /exactly 4 finite numbers/],
    ['card.ease', 'bezier', [0.1, 0.2, 0.3, '1'], /exactly 4 finite numbers/],
    ['card.tint', 'color', "red'; alert(1); '", /needs a colour/],
    ['card.tint', 'color', 'url(javascript:1)', /needs a colour/],
    ['card.bg', 'gradient', 'linear-gradient(90deg, #fff, #000); } body { x: y', /CSS gradient/],
    ['card.label', 'string', '</script><script>alert(1)</script>', /plain text/],
    ['card.shadow', 'shadow', '0 8px 24px red; } body { x: y', /box-shadow/],
    ['card.shadow', 'shadow', 'url(x) 0 0', /box-shadow/],
    ['card.offset', 'vec2', [1, 2, 3], /2 finite numbers/],
    ['card.path', 'path', [[0, 0], [1, 2, 3, 4, 5]], /2, 3, 4 or 6 finite numbers/],
    ['card.path', 'path', [[0, 0, 0], [1, 1, 1]], /in 2D/],
    ['card.path', 'path', [], /1 to 2000 points/],
    ['scene.path', 'path', [[0, 0, 0], [1, 2, 3, 0.5, 0, 'x']], /finite numbers/],
    ['card.box', 'box', { width: 456, onclick: 1 }, /does not know: onclick/],
    ['card.box', 'box', { width: 'x" + y' }, /finite numbers for width/],
    ['mesh.t', 'transform', { position: [0, 1, 0], rotation: [0, 0, 0] }, /position, rotation and scale/],
    ['scene.cam', 'camera', { position: [0, 0, 5], target: [0, 0, 0], fov: '40' }, /fov between 0 and 180/],
    ['fx.u', 'uniforms', { uTime: { value: 0 }, uNew: { value: 1 } }, /no uniform named uNew/],
    ['fx.u', 'uniforms', { uTime: { value: 0 }, uColor: { value: [1, 0] } }, /shaped like the file/],
    ['card.radius', 'script', 1, /value type mini-editor does not know/],
  ]
  for (const [id, kind, value, msg] of bad) {
    it(`refuses ${kind} ${JSON.stringify(value).slice(0, 50)} for ${id}`, async () => {
      const r = await save({ id, kind, value })
      expect(r.status).toBe(400)
      expect(r.body.error).toMatch(msg)
      expect(r.body.error).not.toMatch(/JSON|\n/)
      expect(read()).toBe(SOURCE)
    })
  }

  it('accepts well formed values of every kind, tangent handles included', async () => {
    const good: [string, string, any][] = [
      ['card.spring', 'spring', { type: 'spring', stiffness: 420, damping: 26, mass: 1 }],
      ['card.ease', 'bezier', [0.2, 0.8, 0.2, 1]],
      ['card.tint', 'color', 'oklch(0.7 0.1 30)'],
      ['card.bg', 'gradient', 'radial-gradient(circle at 50% 50%, #fff 0%, rgb(0 0 0 / 50%) 100%)'],
      ['card.label', 'string', `it's "fine"`],
      ['card.shadow', 'shadow', '0 12px 32px rgba(0, 0, 0, 0.2), inset 0 0 0 1px #eee'],
      ['card.offset', 'vec2', [3, 4]],
      ['card.path', 'path', [[0, 0, 1, 1], [10, 20], [30, 5, -2, 0]]],
      ['scene.path', 'path', [[0, 0, 0, 1, 0, 0], [1, 2, 3, 0.5, 0, 0], [4, 0, 1]]],
      ['card.box', 'box', { width: 480, padding: [8, 16], borderRadius: 24 }],
      ['mesh.t', 'transform', { position: [0, 2, 0], rotation: [0, 0.5, 0], scale: [1, 1, 1] }],
      ['scene.cam', 'camera', { position: [0, 1, 6], target: [0, 0, 0], fov: 45 }],
      ['fx.u', 'uniforms', { uTime: { value: 1.5 }, uColor: { value: [0, 1, 0] } }],
    ]
    for (const [id, kind, value] of good) {
      const r = await save({ id, kind, value })
      expect(r.status, `${id}: ${r.text}`).toBe(200)
    }
    const out = read()
    expect(out).toContain(`spring({ stiffness: 420, damping: 26 })`)
    expect(out).toContain(`path([[0, 0, 0, 1, 0, 0], [1, 2, 3, 0.5, 0, 0], [4, 0, 1]])`)
    expect(out).toContain(`tune('card.label', 'it\\'s "fine"')`)
    expect(out).toContain(`tune('card.shadow', '0 12px 32px rgba(0, 0, 0, 0.2), inset 0 0 0 1px #eee')`)
    expect(out).not.toContain('undefined')
  })
})

describe('the sidecar (Next, Metro)', () => {
  let sc: Awaited<ReturnType<typeof startSidecar>>
  const SC = 3019
  beforeAll(async () => {
    sc = await startSidecar({ root, port: SC, quiet: true, strictPort: true, host: '127.0.0.1' })
  })
  afterAll(() => sc?.close())

  it('listens on loopback only by default', async () => {
    expect(sc.devices).toBe(false)
    expect(await tcpOpen('127.0.0.1', SC)).toBe(true)
    const lan = lanAddress()
    if (lan !== 'localhost') expect(await tcpOpen(lan, SC)).toBe(false)
  })

  it('lets a page on another localhost port save (the Next app), with the token', async () => {
    const origin = 'http://localhost:3010'
    const ping = await send(SC, '/ping', { headers: { origin } })
    expect(ping.headers['access-control-allow-origin']).toBe(origin)
    expect(ping.body.token).toBe(sc.token)
    const r = await save({ id: 'card.radius', kind: 'number', value: 31 }, { origin, 'x-mini-editor-token': sc.token }, { p: SC })
    expect(r.status).toBe(200)
    const evil = await save({ id: 'card.radius', kind: 'number', value: 40 }, { origin: 'https://evil.example', 'x-mini-editor-token': sc.token }, { p: SC })
    expect(evil.status).toBe(403)
    expect(read()).toContain(`tune('card.radius', 31)`)
  })

  it('serves its panel files without a CORS wildcard', async () => {
    const r = await send(SC, '/panel.js')
    expect(r.headers['access-control-allow-origin']).toBeUndefined()
  })

  const ws = (url: string, headers: Record<string, string> = {}) =>
    new Promise<number>((resolve) => {
      const w = new WebSocket(url, { headers })
      w.on('open', () => (w.close(), resolve(101)))
      w.on('unexpected-response', (_req, res) => resolve(res.statusCode!))
      w.on('error', () => resolve(0))
    })

  it('the WebSocket needs the token and an allowed Origin', async () => {
    const base = `ws://127.0.0.1:${SC}/__mini-editor/ws?role=panel`
    expect(await ws(base)).toBe(403)
    expect(await ws(base + '&token=wrong')).toBe(403)
    expect(await ws(base + '&token=' + sc.token, { origin: 'https://evil.example' })).toBe(403)
    expect(await ws(base + '&token=' + sc.token, { host: `evil.example:${SC}` })).toBe(403)
    expect(await ws(base + '&token=' + sc.token, { origin: 'http://localhost:3010' })).toBe(101)
  })
})

describe('devices mode (Expo on a phone)', () => {
  const lan = lanAddress()
  const DEV = 3013
  let sc: Awaited<ReturnType<typeof startSidecar>>
  beforeAll(async () => {
    const r = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mini-editor-dev-')))
    fs.writeFileSync(path.join(r, 'App.tsx'), `import { tune } from '@qbeka/mini-editor'\nexport const r = tune('card.radius', 12)\n`)
    sc = await startSidecar({ root: r, port: DEV, quiet: true, strictPort: true, host: '0.0.0.0', token: 'devices-token-abcdefghijklmnop' })
  })
  afterAll(() => sc?.close())

  it.skipIf(lan === 'localhost')('a LAN client reaches it but never gets the token, and cannot save or connect without it', async () => {
    expect(sc.devices).toBe(true)
    const o = { address: lan, host: `${lan}:${DEV}` }
    const ping = await send(DEV, '/ping', o)
    expect(ping.status).toBe(200)
    expect(ping.body.mini).toBe(true)
    expect(ping.body.token).toBeUndefined()
    const body = { id: 'card.radius', kind: 'number', value: 31 }
    expect((await save(body, {}, { p: DEV, ...o })).status).toBe(403)
    expect((await save(body, { 'x-mini-editor-token': 'guess' }, { p: DEV, ...o })).status).toBe(403)
    // A forged loopback Origin does not help.
    expect((await save(body, { origin: 'http://localhost:8081' }, { p: DEV, ...o })).status).toBe(403)
    // Names other than an IP address are still refused (rebinding).
    expect((await save(body, { 'x-mini-editor-token': sc.token }, { p: DEV, address: lan, host: `evil.example:${DEV}` })).status).toBe(403)
    // With the token baked into its bundle, the phone saves.
    expect((await save(body, { 'x-mini-editor-token': sc.token }, { p: DEV, ...o })).status).toBe(200)
    const w = (q: string) =>
      new Promise<number>((resolve) => {
        const s = new WebSocket(`ws://${lan}:${DEV}/__mini-editor/ws?role=app${q}`)
        s.on('open', () => (s.close(), resolve(101)))
        s.on('unexpected-response', (_r, res) => resolve(res.statusCode!))
        s.on('error', () => resolve(0))
      })
    expect(await w('')).toBe(403)
    expect(await w('&token=' + sc.token)).toBe(101)
  })
})

describe('what reaches the client', () => {
  it('the dev transform carries a root id, never the root path; the token only in devices mode', () => {
    const code = `import { tune } from '@qbeka/mini-editor'\nexport const r = tune('a', 1)\n`
    const plain = devTransform(code, path.join(root, 'a.ts'), { root, endpoint: 'http://localhost:5199/__mini-editor' })!.code
    expect(plain).toContain(`globalThis.__MINI_EDITOR_ROOT_ID__ ??= "${rootId(root)}";`)
    expect(plain).not.toContain(root)
    expect(plain).not.toContain('__MINI_EDITOR_TOKEN__')
    const dev = devTransform(code, path.join(root, 'a.ts'), { root, endpoint: 'http://10.0.0.5:5199/__mini-editor', token: 'abc' })!.code
    expect(dev).toContain(`globalThis.__MINI_EDITOR_TOKEN__ = "abc";`)
  })
})

// r3, defect 2: Vite needs server.allowedHosts for a tunnel (cloudflared, ngrok). The tunnel agent then forwards
// visitors from loopback with the public Host. Saving must stay localhost-only unless the app opts in.
const TUNNEL = 'demo-abc.trycloudflare.com'

describe('tunnels and other hosts (localhost only unless opted in)', () => {
  it('a tunnel request from loopback gets no token and cannot save, even with a valid token', async () => {
    const ping = await send(port, '/ping', { host: TUNNEL, headers: { 'sec-fetch-site': 'same-origin' } })
    expect(ping.status).toBe(403)
    expect(ping.body).toMatchObject({ ok: false, code: 'host', error: 'Saving only works when the app is opened on localhost.' })
    expect(ping.text).not.toContain(token)
    const r = await save({ id: 'card.tint', kind: 'color', value: '#000001' }, { origin: `https://${TUNNEL}`, 'x-mini-editor-token': token }, { host: TUNNEL })
    expect(r.status).toBe(403)
    expect(read()).toBe(SOURCE)
  })

  it.skipIf(lanAddress() === 'localhost')('a LAN client that claims Host: localhost cannot save with a leaked token', async () => {
    const h = await new Promise<http.Server>((resolve) => {
      const handler = createHandler({ root, origins: 'same', token: 'lan-token-0123456789abcdefgh' })
      const s = http.createServer((req, res) => void handler(req, res))
      s.listen(0, '0.0.0.0', () => resolve(s))
    })
    try {
      const p = (h.address() as AddressInfo).port
      const lan = lanAddress()
      expect((await send(p, '/ping', { address: lan, host: `localhost:${p}` })).body.token).toBeUndefined()
      const r = await save({ id: 'card.radius', kind: 'number', value: 31 }, { 'x-mini-editor-token': 'lan-token-0123456789abcdefgh' }, { p, address: lan, host: `localhost:${p}` })
      expect(r.status).toBe(403)
      expect(r.body.code).toBe('host')
      // The same request from this machine saves.
      expect((await save({ id: 'card.radius', kind: 'number', value: 31 }, { 'x-mini-editor-token': 'lan-token-0123456789abcdefgh' }, { p })).status).toBe(200)
    } finally {
      h.close()
    }
  })

  it('remote: a list lets those names read the token and save from their own origin, nobody else', async () => {
    const s = await listen(createHandler({ root, origins: 'same', token: 'remote-token-0123456789abcdef', remote: ['.trycloudflare.com'] }))
    try {
      const p = (s.address() as AddressInfo).port
      const ping = await send(p, '/ping', { host: TUNNEL, headers: { 'sec-fetch-site': 'same-origin' } })
      expect(ping.body.token).toBe('remote-token-0123456789abcdef')
      const ok = await save({ id: 'card.tint', kind: 'color', value: '#000001' }, { origin: `https://${TUNNEL}`, 'x-mini-editor-token': 'remote-token-0123456789abcdef' }, { p, host: TUNNEL })
      expect(ok.status).toBe(200)
      expect(read()).toContain(`tune('card.tint', '#000001')`)
      // Other names, foreign origins and cross-site loads stay out.
      expect((await send(p, '/ping', { host: 'evil.example' })).status).toBe(403)
      const foreign = await save({ id: 'card.tint', kind: 'color', value: '#000002' }, { origin: 'https://evil.example', 'x-mini-editor-token': 'remote-token-0123456789abcdef' }, { p, host: TUNNEL })
      expect(foreign.status).toBe(403)
      expect((await send(p, '/ping', { host: TUNNEL, headers: { 'sec-fetch-site': 'cross-site' } })).body.token).toBeUndefined()
      expect(read()).toContain(`tune('card.tint', '#000001')`)
    } finally {
      s.close()
    }
  })

  it('remote: true accepts any Host, still same origin only', async () => {
    const s = await listen(createHandler({ root, origins: 'same', token: 'remote-token-0123456789abcdef', remote: true }))
    try {
      const p = (s.address() as AddressInfo).port
      expect((await send(p, '/ping', { host: 'my-box.example:8443' })).body.token).toBe('remote-token-0123456789abcdef')
      const ok = await save({ id: 'card.radius', kind: 'number', value: 30 }, { origin: 'https://my-box.example:8443', 'x-mini-editor-token': 'remote-token-0123456789abcdef' }, { p, host: 'my-box.example:8443' })
      expect(ok.status).toBe(200)
      const foreign = await save({ id: 'card.radius', kind: 'number', value: 40 }, { origin: 'https://evil.example', 'x-mini-editor-token': 'remote-token-0123456789abcdef' }, { p, host: 'my-box.example:8443' })
      expect(foreign.status).toBe(403)
      expect(read()).toContain(`tune('card.radius', 30)`)
    } finally {
      s.close()
    }
  })

  it('knows which allowedHosts reach beyond this machine', () => {
    expect(remoteHostsIn(undefined)).toBe(false)
    expect(remoteHostsIn([])).toBe(false)
    expect(remoteHostsIn(['localhost', '.localhost', 'app.localhost', '127.0.0.1'])).toBe(false)
    expect(remoteHostsIn(['.trycloudflare.com'])).toBe(true)
    expect(remoteHostsIn(['localhost', 'my-box.local'])).toBe(true)
    expect(remoteHostsIn(true)).toBe(true)
  })
})

describe('the Vite plugin behind a tunnel', () => {
  const warnings: string[] = []
  const logger = createLogger('warn', { allowClearScreen: false })
  logger.warn = (msg) => void warnings.push(msg)
  logger.warnOnce = (msg) => void warnings.push(msg)

  async function vite(plugin: ReturnType<typeof miniEditor>) {
    const v = await createServer({
      configFile: false,
      root,
      logLevel: 'warn',
      customLogger: logger,
      appType: 'custom',
      optimizeDeps: { noDiscovery: true, include: [] },
      server: { middlewareMode: true, hmr: false, ws: false, allowedHosts: ['.trycloudflare.com'] },
      plugins: [plugin],
    })
    const s = await new Promise<http.Server>((resolve) => {
      const h = http.createServer(v.middlewares)
      h.listen(0, '127.0.0.1', () => resolve(h))
    })
    return { port: (s.address() as AddressInfo).port, close: async () => (s.close(), await v.close()) }
  }

  it('saving stays localhost-only with server.allowedHosts, and says so once', async () => {
    warnings.length = 0
    const v = await vite(miniEditor())
    try {
      expect(warnings.filter((w) => w.includes('saving stays localhost-only'))).toHaveLength(1)
      expect(warnings.join('\n')).not.toContain('allowRemote is on')
      const ping = await send(v.port, '/ping', { host: TUNNEL, headers: { 'sec-fetch-site': 'same-origin' } })
      expect(ping.status).toBe(403)
      expect(ping.body.token).toBeUndefined()
      const local = await send(v.port, '/ping', { host: `localhost:${v.port}` })
      expect(local.body.token).toMatch(/^[\w-]{32}$/)
      const r = await save({ id: 'card.tint', kind: 'color', value: '#000001' }, { origin: `https://${TUNNEL}`, 'x-mini-editor-token': local.body.token }, { p: v.port, host: TUNNEL })
      expect(r.status).toBe(403)
      expect(r.body.code).toBe('host')
      expect(read()).toBe(SOURCE)
      // From localhost the same server saves.
      const ok = await save({ id: 'card.tint', kind: 'color', value: '#000003' }, { origin: `http://localhost:${v.port}`, 'x-mini-editor-token': local.body.token }, { p: v.port, host: `localhost:${v.port}` })
      expect(ok.status).toBe(200)
    } finally {
      await v.close()
    }
  })

  it('allowRemote: true lets the tunnel save, with a warning every start; hosts Vite refuses stay out', async () => {
    for (let i = 0; i < 2; i++) {
      warnings.length = 0
      const v = await vite(miniEditor({ allowRemote: true }))
      try {
        expect(warnings.filter((w) => w.includes('miniEditor({ allowRemote }) is on: anyone who can open this dev server'))).toHaveLength(1)
        const ping = await send(v.port, '/ping', { host: TUNNEL, headers: { 'sec-fetch-site': 'same-origin' } })
        expect(ping.body.token).toMatch(/^[\w-]{32}$/)
        const r = await save({ id: 'card.tint', kind: 'color', value: `#00000${i + 1}` }, { origin: `https://${TUNNEL}`, 'x-mini-editor-token': ping.body.token }, { p: v.port, host: TUNNEL })
        expect(r.status, r.text).toBe(200)
        expect(read()).toContain(`tune('card.tint', '#00000${i + 1}')`)
        // Vite's own host check still runs first.
        expect((await send(v.port, '/ping', { host: 'evil.example' })).status).toBe(403)
      } finally {
        await v.close()
      }
    }
  })

  it('allowRemote: a list narrows it to those names', async () => {
    const v = await vite(miniEditor({ allowRemote: ['only-this.trycloudflare.com'] }))
    try {
      expect((await send(v.port, '/ping', { host: TUNNEL })).status).toBe(403)
      expect((await send(v.port, '/ping', { host: 'only-this.trycloudflare.com' })).body.token).toMatch(/^[\w-]{32}$/)
    } finally {
      await v.close()
    }
  })
})

// r3, defect 7: the sidecar answered any http://localhost:* page. It is pinned to the app's dev server port.
describe('the sidecar pinned to the dev origin', () => {
  const PINNED = 3012
  let sc: Awaited<ReturnType<typeof startSidecar>>
  let r2 = ''
  beforeAll(async () => {
    r2 = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mini-editor-pin-')))
    fs.writeFileSync(path.join(r2, 'card.ts'), `import { tune } from '@qbeka/mini-editor'\nexport const r = tune('card.radius', 12)\n`)
    sc = await startSidecar({ root: r2, port: PINNED, quiet: true, strictPort: true, host: '127.0.0.1', appPort: 3000 })
  })
  afterAll(() => sc?.close())
  const body = { id: 'card.radius', kind: 'number', value: 31 }
  const card = () => fs.readFileSync(path.join(r2, 'card.ts'), 'utf8')

  it('another localhost port is refused: no token, no save', async () => {
    for (const origin of ['http://localhost:3001', 'http://127.0.0.1:5173', 'http://localhost', 'http://[::1]:8081']) {
      const ping = await send(PINNED, '/ping', { host: `localhost:${PINNED}`, headers: { origin } })
      expect(ping.status, origin).toBe(403)
      expect(ping.body.token).toBeUndefined()
      expect(ping.headers['access-control-allow-origin']).toBeUndefined()
      expect((await save(body, { origin, 'x-mini-editor-token': sc.token }, { p: PINNED, host: `localhost:${PINNED}` })).status).toBe(403)
    }
    expect(card()).toContain(`tune('card.radius', 12)`)
  })

  it('the app on its port saves, as localhost, 127.0.0.1 or [::1]', async () => {
    for (const origin of ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000', 'https://localhost:3000']) {
      const ping = await send(PINNED, '/ping', { host: `localhost:${PINNED}`, headers: { origin } })
      expect(ping.body.token, origin).toBe(sc.token)
      expect(ping.headers['access-control-allow-origin']).toBe(origin)
    }
    const r = await save(body, { origin: 'http://localhost:3000', 'x-mini-editor-token': sc.token }, { p: PINNED, host: `localhost:${PINNED}` })
    expect(r.status).toBe(200)
  })

  it('React Native (no Origin) and the panel the sidecar serves still work', async () => {
    expect((await send(PINNED, '/ping', { host: `localhost:${PINNED}` })).body.token).toBe(sc.token)
    const own = `http://localhost:${PINNED}`
    expect((await send(PINNED, '/ping', { host: `localhost:${PINNED}`, headers: { origin: own } })).body.token).toBe(sc.token)
    const ws = (origin?: string) =>
      new Promise<number>((resolve) => {
        const w = new WebSocket(`ws://127.0.0.1:${PINNED}/__mini-editor/ws?role=panel&token=${sc.token}`, origin ? { headers: { origin } } : {})
        w.on('open', () => (w.close(), resolve(101)))
        w.on('unexpected-response', (_req, res) => resolve(res.statusCode!))
        w.on('error', () => resolve(0))
      })
    expect(await ws()).toBe(101)
    expect(await ws(`http://127.0.0.1:${PINNED}`)).toBe(101)
    expect(await ws('http://localhost:3000')).toBe(101)
    expect(await ws('http://localhost:3001')).toBe(403)
  })
})

// r3, defect 7: `serve` returned /.env and followed symlinks out of the folder.
describe('serve keeps dotfiles and symlinks out', () => {
  const SERVE = 3014
  let dir = ''
  let s: http.Server
  beforeAll(async () => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mini-editor-serve-sec-')))
    const put = (f: string, t: string) => (fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }), fs.writeFileSync(path.join(dir, f), t))
    put('index.html', '<!doctype html><title>ok</title>')
    put('ok.txt', 'ok')
    put('.env', 'SECRET=1')
    put('.git/config', '[core]')
    put('sub/.hidden/x.txt', 'hidden')
    put('sub/.npmrc', 'token')
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'outside')
    fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(dir, 'link-out.txt'))
    fs.symlinkSync(outside, path.join(dir, 'linkdir'))
    fs.symlinkSync(path.join(dir, '.env'), path.join(dir, 'env.txt'))
    fs.symlinkSync(path.join(dir, 'ok.txt'), path.join(dir, 'link-in.txt'))
    s = await serve(dir, SERVE, { strictPort: true, host: '127.0.0.1' })
  })
  afterAll(() => s?.close())
  const get = (p: string, host = `localhost:${SERVE}`) =>
    new Promise<{ status: number; text: string }>((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port: SERVE, path: p, headers: { host } }, (res) => {
        let text = ''
        res.on('data', (c) => (text += c))
        res.on('end', () => resolve({ status: res.statusCode!, text }))
      })
      r.on('error', reject)
      r.end()
    })

  it('refuses dotfiles and dot-directories in any segment, encoded too', async () => {
    for (const p of ['/.env', '/%2eenv', '/%2Eenv', '/.git/config', '/%2egit/config', '/.git', '/sub/.hidden/x.txt', '/sub/%2ehidden/x.txt', '/sub/.npmrc', '/sub/%2enpmrc', '/x/../.env', '/%2e%2e/etc/passwd', '/.%2e/.env']) {
      const r = await get(p)
      expect(r.status, p).toBe(404)
      expect(r.text).not.toMatch(/SECRET|core|hidden|token/)
    }
  })

  it('does not follow symlinks out of the root, or into a dotfile', async () => {
    for (const p of ['/link-out.txt', '/linkdir/secret.txt', '/env.txt']) {
      const r = await get(p)
      expect(r.status, p).toBe(404)
      expect(r.text).not.toMatch(/outside|SECRET/)
    }
  })

  it('still serves the page, plain files and symlinks that stay inside', async () => {
    expect((await get('/')).status).toBe(200)
    expect((await get('/')).text).toContain('<title>ok</title>')
    expect((await get('/ok.txt')).text).toBe('ok')
    expect((await get('/link-in.txt')).text).toBe('ok')
  })

  it('a tunnel Host cannot even load the page, unless --allow-remote names it (with a warning)', async () => {
    expect((await get('/', TUNNEL)).status).toBe(403)
    const warn = console.warn
    const said: string[] = []
    console.warn = (m: string) => void said.push(m)
    let r: http.Server | undefined
    try {
      const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mini-editor-serve-remote-')))
      fs.writeFileSync(path.join(d, 'index.html'), `<!doctype html><script type="module">\nimport { tune } from '@qbeka/mini-editor'\ndocument.body.style.background = tune('page.bg', '#f4f1ea')\n</script>\n`)
      r = await serve(d, SERVE + 1, { strictPort: true, host: '127.0.0.1', allowRemote: ['.trycloudflare.com'] })
      expect(said.filter((m) => m.includes('--allow-remote is on: anyone who can open this dev server'))).toHaveLength(1)
      const p = SERVE + 1
      const ping = await send(p, '/ping', { host: TUNNEL, headers: { 'sec-fetch-site': 'same-origin' } })
      expect(ping.body.token).toMatch(/^[\w-]{32}$/)
      const ok = await save({ id: 'page.bg', kind: 'color', value: '#dfe9f5' }, { origin: `https://${TUNNEL}`, 'x-mini-editor-token': ping.body.token }, { p, host: TUNNEL })
      expect(ok.status, ok.text).toBe(200)
      expect(fs.readFileSync(path.join(d, 'index.html'), 'utf8')).toContain(`tune('page.bg', '#dfe9f5')`)
      expect((await send(p, '/ping', { host: 'evil.example' })).status).toBe(403)
    } finally {
      console.warn = warn
      r?.close()
    }
  })
})
