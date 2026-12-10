// Port probing shared by the sidecar and `mini-editor serve`.
import net from 'node:net'

/** Does anything accept TCP connections here? Catches servers on 0.0.0.0 or :: that a 127.0.0.1 bind would shadow. */
export function tcpOpen(host: string, port: number, ms = 500): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect({ host, port })
    const done = (v: boolean) => (s.destroy(), resolve(v))
    s.setTimeout(ms, () => done(false))
    s.once('connect', () => done(true))
    s.once('error', () => done(false))
  })
}
