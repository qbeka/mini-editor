// Who may talk to the save server. Every adapter goes through these checks:
// a loopback Host (no DNS rebinding, no tunnels), an allowed Origin (no foreign pages), a loopback peer, and a
// per-session token on writes. Remote access (tunnels, other hosts) is an explicit opt-in: GuardOptions.remote.
import crypto from 'node:crypto'
import net from 'node:net'
import path from 'node:path'
import type { IncomingMessage } from 'node:http'

export const TOKEN_HEADER = 'x-mini-editor-token'

export function newToken(): string {
  return crypto.randomBytes(24).toString('base64url')
}

/** A short, stable name for a project root. /ping shows this instead of the path. */
export function rootId(root: string): string {
  return crypto.createHash('sha256').update(path.resolve(root)).digest('hex').slice(0, 12)
}

const bare = (h: string) => h.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')

export function isLoopbackName(host: string): boolean {
  const h = bare(host)
  if (h === 'localhost' || h.endsWith('.localhost')) return true
  if (net.isIPv4(h)) return h.startsWith('127.')
  if (net.isIPv6(h)) return h === '::1' || /^::ffff:127\./.test(h) || /^(0+:){7}0*1$/.test(h)
  return false
}

/** Hostname of a Host header ("localhost:5173", "[::1]:3000"), or null when malformed. */
export function hostnameOf(host: string | undefined): string | null {
  if (!host) return null
  const m = /^(\[[^\]]+\]|[^:/\s]+)(?::(\d+))?$/.exec(host.trim())
  return m ? bare(m[1]) : null
}

export function isLoopbackAddress(addr: string | undefined): boolean {
  return !!addr && isLoopbackName(addr)
}

/** The bind address asked for with MINI_EDITOR_HOST, or 127.0.0.1. */
export function bindHost(asked = process.env.MINI_EDITOR_HOST): string {
  return asked && asked.trim() ? asked.trim() : '127.0.0.1'
}

export interface GuardOptions {
  token: string
  /** 'same': only the server's own origin (Vite, serve). 'loopback': pages on localhost (the sidecar). */
  origins: 'same' | 'loopback'
  /** With origins 'loopback': only pages on these localhost ports (the Next or Metro dev server). Any port when left out. */
  appPorts?: number[]
  /** Devices mode: LAN clients may connect by IP address. They still need the token. */
  devices?: boolean
  /**
   * Opt-in remote access. true: any Host that reaches this server (the dev server checks Host itself first).
   * A list: these names too, a leading dot matches subdomains. Either way the token goes to every client
   * that can open the page, wherever it connects from, so anyone who can reach the server can save.
   */
  remote?: boolean | string[]
}

export type Verdict = { ok: true; origin?: string } | { ok: false; status: number; error: string; code: 'host' | 'origin' | 'token' }

const refuse = (code: 'host' | 'origin' | 'token', error: string): Verdict => ({ ok: false, status: 403, error, code })

export const MESSAGES = {
  host: 'Saving only works when the app is opened on localhost.',
  origin: 'Saving only works from the app on localhost, not from another site.',
  token: 'This page has an old editor session. Reload it and save again.',
}

/** Does a host name match a list entry? A leading dot matches the name and its subdomains. */
export function hostMatches(h: string, list: string[]): boolean {
  return list.some((a) => {
    const x = bare(a)
    return x.startsWith('.') ? h === x.slice(1) || h.endsWith(x) : h === x
  })
}

function hostOk(host: string | undefined, o: GuardOptions): boolean {
  const h = hostnameOf(host)
  if (!h) return false
  if (isLoopbackName(h)) return true
  if (o.devices && net.isIP(h)) return true
  if (o.remote === true) return true
  return Array.isArray(o.remote) && hostMatches(h, o.remote)
}

const portOfUrl = (u: URL) => Number(u.port || (u.protocol === 'https:' ? 443 : 80))

/** Host and Origin. Run on every request to the save server, WebSocket handshakes included. */
export function checkRequest(req: IncomingMessage, o: GuardOptions): Verdict {
  const host = req.headers.host
  if (!hostOk(host, o)) return refuse('host', MESSAGES.host)
  const origin = req.headers.origin
  if (origin === undefined) return { ok: true }
  let u: URL
  try {
    u = new URL(origin)
  } catch {
    return refuse('origin', MESSAGES.origin)
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return refuse('origin', MESSAGES.origin)
  if (u.host === host) return { ok: true, origin }
  if (o.origins === 'loopback' && isLoopbackName(u.hostname) && (!o.appPorts || o.appPorts.includes(portOfUrl(u)))) return { ok: true, origin }
  return refuse('origin', MESSAGES.origin)
}

export function tokenOk(given: unknown, token: string): boolean {
  if (typeof given !== 'string' || !given) return false
  const a = Buffer.from(given), b = Buffer.from(token)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

/**
 * Is this client local? A loopback peer that asked for a loopback name (a tunnel agent on loopback forwards a
 * public Host, so the peer alone is not enough). Devices mode adds LAN peers that asked for an IP address.
 */
export function isLocalClient(req: IncomingMessage, o: GuardOptions): boolean {
  if (isLoopbackClient(req)) return true
  const h = hostnameOf(req.headers.host)
  return !!o.devices && !!h && net.isIP(h) > 0
}

/** A loopback peer that asked for a loopback name. */
export function isLoopbackClient(req: IncomingMessage): boolean {
  const h = hostnameOf(req.headers.host)
  return !!h && isLoopbackName(h) && isLoopbackAddress(req.socket.remoteAddress)
}

/** May this client save? Local clients, or anyone the guard let in when remote access is on. */
export function maySave(req: IncomingMessage, o: GuardOptions): boolean {
  return !!o.remote || isLocalClient(req, o)
}

/**
 * May this request read the token? Only a client on this machine that asked for a loopback name (LAN devices
 * get it baked into their bundle instead), or anyone when remote access is on. And only a request a browser
 * would let the page read: an allowed Origin, or no Origin at all (a same-origin GET, Node, React Native),
 * never a cross-site no-cors load.
 */
export function mayReadToken(req: IncomingMessage, v: Verdict, o?: GuardOptions): boolean {
  if (!v.ok || !(isLoopbackClient(req) || o?.remote)) return false
  if (v.origin) return true
  const site = req.headers['sec-fetch-site']
  return site === undefined || site === 'same-origin' || site === 'none'
}

/** Is any entry of Vite's server.allowedHosts a name beyond this machine? */
export function remoteHostsIn(allowed: unknown): boolean {
  if (allowed === true) return true
  return Array.isArray(allowed) && allowed.some((a) => typeof a === 'string' && !isLoopbackName(a.replace(/^\./, '')))
}

export const REMOTE_WARNING = (what: string) =>
  `[mini-editor] ${what} is on: anyone who can open this dev server (a tunnel URL, an allowed host, your LAN) can rewrite tuned values in your source files. Turn it off when you are done sharing.`
