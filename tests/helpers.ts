// Shared helpers for the e2e specs: start and stop servers the specs own.
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

export interface Proc { child: ChildProcess; log: () => string; stop: () => Promise<void> }

export function start(cmd: string, args: string[], o: { cwd: string; env?: Record<string, string> }): Proc {
  let out = ''
  const child = spawn(cmd, args, { cwd: o.cwd, env: { ...process.env, FORCE_COLOR: '0', ...o.env }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout!.on('data', (d) => (out += d))
  child.stderr!.on('data', (d) => (out += d))
  return {
    child,
    log: () => out,
    stop: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null) return resolve()
        child.once('exit', () => resolve())
        try {
          process.kill(-child.pid!, 'SIGTERM')
        } catch {
          resolve()
        }
        setTimeout(() => {
          try {
            process.kill(-child.pid!, 'SIGKILL')
          } catch {}
        }, 4000)
      }),
  }
}

export function run(cmd: string, args: string[], o: { cwd: string; env?: Record<string, string> }): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const p = start(cmd, args, o)
    p.child.once('exit', (code) => resolve({ code: code ?? 1, out: p.log() }))
  })
}

export async function waitFor(url: string, ms = 90_000, p?: Proc) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (p && p.child.exitCode !== null) throw new Error(`server exited:\n${p.log()}`)
    try {
      const r = await fetch(url)
      if (r.ok) return
    } catch {}
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error(`timed out waiting for ${url}\n${p?.log() ?? ''}`)
}

export function walk(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

/** Markers that only exist in mini-editor's dev runtime, overlay (a <mini-editor> host in a shadow root), hook and save client. */
// '"mini-editor"' is the overlay's element name (the helpers' Symbol.for("mini-editor.kind") tag is allowed to ship).
export const EDITOR_MARKERS = ['__MINI_EDITOR__', '"mini-editor"', 'attachShadow', '__useTune', '/__mini-editor', 'data-me-src']

// Frameworks' own shadow roots, which are not ours: Next's route announcer.
const FOREIGN_SHADOW = ['__next-route-announcer__']
function ownShadow(s: string) {
  let i = -1
  while ((i = s.indexOf('attachShadow', i + 1)) !== -1) {
    const around = s.slice(Math.max(0, i - 800), i + 200)
    if (!FOREIGN_SHADOW.some((f) => around.includes(f))) return true
  }
  return false
}

export function scan(files: string[]) {
  const hits: { marker: string; file: string }[] = []
  let bytes = 0, gzip = 0
  for (const f of files) {
    const buf = fs.readFileSync(f)
    bytes += buf.length
    gzip += zlib.gzipSync(buf).length
    const s = buf.toString('utf8')
    for (const m of EDITOR_MARKERS) {
      const hit = m === 'attachShadow' ? ownShadow(s) : m === '"mini-editor"' ? /["'`]mini-editor["'`]/.test(s) : s.includes(m)
      if (hit) hits.push({ marker: m, file: f })
    }
  }
  return { files: files.length, bytes, gzip, hits }
}

/** This machine's LAN IPv4 address, or undefined when offline. */
export function lanIp(): string | undefined {
  for (const list of Object.values(os.networkInterfaces())) for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) return a.address
}

/** Does anything accept TCP connections on host:port? */
export function tcpOpen(host: string, port: number, ms = 800): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect({ host, port })
    const done = (v: boolean) => (s.destroy(), resolve(v))
    s.setTimeout(ms, () => done(false))
    s.once('connect', () => done(true))
    s.once('error', () => done(false))
  })
}
