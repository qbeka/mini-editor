// Finding the save server when another app holds its port, and the messages a person sees when it fails.
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { forgetEndpoint, friendlyError, replyError, resolveEndpoint, SaveError } from '../src/endpoint'
import { createHandler } from '../src/server/handler'
import { rootId } from '../src/server/guard'
import { Store } from '../src/store'

const FOREIGN = 5194 // answers 404 with plain text, like another dev server
const MINE = 5195 // our handler, where a sidecar lands when FOREIGN is taken
const EMPTY = 5196 // nothing listens here
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-editor-endpoint-'))
const ep = (port: number) => `http://localhost:${port}/__mini-editor`

const servers: http.Server[] = []
const listen = (port: number, fn: http.RequestListener) =>
  new Promise<http.Server>((resolve, reject) => {
    const s = http.createServer(fn)
    s.once('error', reject)
    s.listen(port, () => (servers.push(s), resolve(s)))
  })

beforeAll(async () => {
  fs.writeFileSync(path.join(root, 'a.ts'), `import { tune } from '@qbeka/mini-editor'\nexport const r = tune('a.radius', 12)\n`)
  await listen(FOREIGN, (_req, res) => {
    res.statusCode = 404
    res.end('Cannot GET')
  })
  const handler = createHandler({ root, origins: 'loopback' })
  await listen(MINE, (req, res) => void handler(req, res))
})
afterAll(() => servers.forEach((s) => s.close()))
beforeEach(() => forgetEndpoint())

describe('resolveEndpoint', () => {
  it('uses the configured endpoint when it is ours', async () => {
    expect(await resolveEndpoint(ep(MINE), rootId(root))).toBe(ep(MINE))
  })

  it('walks past a port another app holds and checks the root', async () => {
    expect(await resolveEndpoint(ep(FOREIGN), rootId(root))).toBe(ep(MINE))
  })

  it('does not take a sidecar that serves another project', async () => {
    const err = await resolveEndpoint(ep(FOREIGN), rootId('/some/other/app')).catch((e) => e)
    expect(err).toBeInstanceOf(SaveError)
    expect(err.message).toBe(`Port ${FOREIGN} belongs to another app. Set MINI_EDITOR_PORT.`)
  })

  it('says when nothing is running', async () => {
    const err = await resolveEndpoint(ep(EMPTY), rootId(root)).catch((e) => e)
    expect(err.message).toBe('Save server not reachable. Is the dev server running?')
  })

  it('caches the answer', async () => {
    const a = resolveEndpoint(ep(FOREIGN), rootId(root))
    expect(resolveEndpoint(ep(FOREIGN), rootId(root))).toBe(a)
    await a
  })
})

describe('friendlyError', () => {
  it('never shows raw exception text', () => {
    expect(friendlyError(new SyntaxError('Unexpected end of JSON input'), ep(5199))).toBe('Save failed. See the dev server log.')
    expect(friendlyError(new TypeError('Failed to fetch'), ep(5199))).toBe('Save server not reachable on port 5199. Is the dev server running?')
    expect(friendlyError(new TypeError('fetch failed'), '/__mini-editor')).toBe('Save server not reachable. Is the dev server running?')
    expect(friendlyError(new SaveError('Port 5199 belongs to another app. Set MINI_EDITOR_PORT.', 'foreign'), ep(5199))).toBe('Port 5199 belongs to another app. Set MINI_EDITOR_PORT.')
    expect(friendlyError('{"ok":false}', ep(5199))).toBe('Save failed. See the dev server log.')
  })

  it('keeps the sentences our server writes for people', () => {
    expect(replyError(409, { ok: false, error: '"a" is used in 2 files: a.ts, b.ts. Give each call its own id.' })).toBe('"a" is used in 2 files: a.ts, b.ts. Give each call its own id.')
    expect(replyError(404, null)).toBe('Save server not found. Is the dev server running?')
    expect(replyError(200, null)).toBe('The save server sent a reply mini-editor cannot read. Check MINI_EDITOR_PORT.')
    expect(replyError(500, { ok: false, error: 'TypeError: x is undefined\n    at foo' })).toBe('Save failed. See the dev server log.')
  })
})

describe('Store.save', () => {
  it('saves through the port it found', async () => {
    const store = new Store()
    store.endpoint = ep(FOREIGN)
    ;(globalThis as any).__MINI_EDITOR_ROOT_ID__ = rootId(root)
    try {
      store.read('a.radius', 12)
      store.set('a.radius', 20)
      const [r] = await store.save()
      expect(r).toMatchObject({ ok: true, file: 'a.ts' })
      expect(fs.readFileSync(path.join(root, 'a.ts'), 'utf8')).toContain(`tune('a.radius', 20)`)
    } finally {
      delete (globalThis as any).__MINI_EDITOR_ROOT_ID__
    }
  })

  it('turns an empty or HTML reply into a sentence', async () => {
    const s = await listen(0, (req, res) => {
      if (req.url?.endsWith('/ping')) return res.end(JSON.stringify({ ok: true, mini: true, id: rootId(root) }))
      res.end('') // a proxy that drops the body
    })
    const port = (s.address() as AddressInfo).port
    const store = new Store()
    store.endpoint = ep(port)
    store.read('a.radius', 20)
    store.set('a.radius', 30)
    const [r] = await store.save()
    expect(r.ok).toBe(false)
    expect(r.error).toBe('The save server sent a reply mini-editor cannot read. Check MINI_EDITOR_PORT.')
    expect(r.error).not.toMatch(/JSON|Unexpected/)
  })

  it('reports another app on the port instead of a JSON exception', async () => {
    const store = new Store()
    store.endpoint = ep(FOREIGN)
    ;(globalThis as any).__MINI_EDITOR_ROOT_ID__ = rootId('/some/other/app')
    try {
      store.read('a.radius', 20)
      store.set('a.radius', 40)
      const [r] = await store.save()
      expect(r).toEqual({ id: 'a.radius', ok: false, error: `Port ${FOREIGN} belongs to another app. Set MINI_EDITOR_PORT.` })
    } finally {
      delete (globalThis as any).__MINI_EDITOR_ROOT_ID__
    }
  })
})

describe('/ping', () => {
  it('answers { mini: true, id } and a token for this machine, never the root path', async () => {
    const j = await (await fetch(ep(MINE) + '/ping')).json()
    expect(j).toMatchObject({ mini: true, id: rootId(root) })
    expect(j.token).toMatch(/^[\w-]{32}$/)
    expect(JSON.stringify(j)).not.toContain(path.resolve(root))
  })
})
