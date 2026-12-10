// The sidecar Next and Metro start: a port another app holds moves it to the next free one, and a second
// process of the same dev server shares it instead of moving again.
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { argvPort, startSidecar } from '../src/server/sidecar'
import { nextPort } from '../src/next'
import { metroPort } from '../src/metro'
import { serve } from '../src/cli/serve'
import { rootId } from '../src/server/guard'

const closers: (() => void)[] = []
afterAll(() => closers.forEach((c) => c()))

const foreign = (port: number, host?: string) =>
  new Promise<void>((resolve, reject) => {
    const s = http.createServer((_req, res) => {
      res.statusCode = 404
      res.end('Not found')
    })
    s.once('error', reject)
    s.listen(port, host, () => (closers.push(() => s.close()), resolve()))
  })

const ping = async (port: number) => (await fetch(`http://127.0.0.1:${port}/__mini-editor/ping`)).json()

describe('startSidecar', () => {
  it('moves past a port another app holds, and a second process shares it', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-editor-sidecar-'))
    await foreign(3017, '0.0.0.0')
    const a = await startSidecar({ root, port: 3017, quiet: true })
    closers.push(a.close)
    expect(a.port).toBe(3018)
    expect(await ping(3018)).toMatchObject({ mini: true, id: rootId(root) })

    // Next loads its config in another process: same root, no global from the first call.
    delete (globalThis as any)['__MINI_EDITOR_SIDECAR__' + path.resolve(root)]
    const b = await startSidecar({ root, port: 3017, quiet: true })
    expect(b.port).toBe(3018)
    // It shares the first sidecar's session token, read from /ping.
    expect(b.token).toBe(a.token)
  })

  it('treats [::1] answered by another server as taken (browsers resolve localhost there)', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-editor-sidecar-'))
    await foreign(3015, '::1')
    const s = await startSidecar({ root, port: 3015, quiet: true })
    closers.push(s.close)
    expect(s.port).toBe(3016)
  })

  it('strictPort fails instead of moving', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-editor-sidecar-'))
    await expect(startSidecar({ root, port: 3017, quiet: true, strictPort: true })).rejects.toMatchObject({ code: 'EADDRINUSE' })
  })
})

describe('serve', () => {
  it('moves to the next free port unless the port was asked for', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-editor-serve-'))
    await foreign(3010, '::')
    const s = await serve(dir, 3010)
    closers.push(() => s.close())
    expect((s.address() as any).port).toBe(3011)
    await expect(serve(dir, 3010, { strictPort: true })).rejects.toThrow('Port 3010 is taken. Pick another with --port.')
  })
})

describe('the app port the sidecar pins to', () => {
  const keep = { PORT: process.env.PORT, RCT_METRO_PORT: process.env.RCT_METRO_PORT, argv: process.argv }
  afterEach(() => {
    for (const k of ['PORT', 'RCT_METRO_PORT'] as const) keep[k] === undefined ? delete process.env[k] : (process.env[k] = keep[k])
    process.argv = keep.argv
  })

  it('reads ports from argv in every spelling', () => {
    expect(argvPort(['node', 'next', 'dev', '--port', '3010'])).toBe(3010)
    expect(argvPort(['node', 'next', 'dev', '-p', '3011'])).toBe(3011)
    expect(argvPort(['node', 'expo', 'start', '--port=8082'])).toBe(8082)
    expect(argvPort(['node', 'next', 'dev', '--port', 'abc'])).toBeUndefined()
    expect(argvPort(['node', 'next', 'dev'])).toBeUndefined()
  })

  it('Next: the option, then PORT (Next sets it before loading the config), then argv, then 3000', () => {
    delete process.env.PORT
    process.argv = ['node', 'next', 'dev']
    expect(nextPort()).toBe(3000)
    process.argv = ['node', 'next', 'dev', '--port', '3012']
    expect(nextPort()).toBe(3012)
    process.env.PORT = '3013'
    expect(nextPort()).toBe(3013)
    expect(nextPort({ appPort: 4000 })).toBe(4000)
  })

  it('Metro: the option, then RCT_METRO_PORT (Expo sets it), argv, the config, then 8081', () => {
    delete process.env.RCT_METRO_PORT
    process.argv = ['node', 'expo', 'start']
    expect(metroPort({})).toBe(8081)
    expect(metroPort({ server: { port: 8090 } })).toBe(8090)
    process.argv = ['node', 'react-native', 'start', '--port', '8091']
    expect(metroPort({ server: { port: 8090 } })).toBe(8091)
    process.env.RCT_METRO_PORT = '8092'
    expect(metroPort({ server: { port: 8090 } })).toBe(8092)
    expect(metroPort({}, { appPort: 19000 })).toBe(19000)
  })
})
