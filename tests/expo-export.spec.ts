// Expo production export: tune() is stripped by the Metro transformer and no editor code ships.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { expect, test } from '@playwright/test'
import { ROOT, run, scan, walk } from './helpers'

const APP = path.join(ROOT, 'examples/expo')

for (const bytecode of [false, true]) {
  test(`expo export --platform ios${bytecode ? '' : ' --no-bytecode'} ships no editor code`, async () => {
    const out = path.join(APP, 'dist', bytecode ? 'e2e-hbc' : 'e2e-js')
    fs.rmSync(out, { recursive: true, force: true })
    const args = ['exec', 'expo', 'export', '--platform', 'ios', '--output-dir', path.relative(APP, out), ...(bytecode ? [] : ['--no-bytecode'])]
    const r = await run('pnpm', args, { cwd: APP, env: { CI: '1' } })
    expect(r.code, r.out).toBe(0)
    const bundles = walk(path.join(out, '_expo/static/js/ios')).filter((f) => /\.(js|hbc)$/.test(f))
    expect(bundles).toHaveLength(1)
    // Hermes bytecode keeps its string table as plain text, so the same scan applies.
    const s = scan(bundles)
    const text = fs.readFileSync(bundles[0], 'latin1')
    console.log(`[expo ${bytecode ? 'hbc' : 'js'}] ${path.basename(bundles[0])}: ${s.bytes} B (${zlib.gzipSync(fs.readFileSync(bundles[0])).length} B gzip), editor markers: ${s.hits.length}`)
    expect(s.hits).toEqual([])
    expect(text).not.toContain('card.spring') // the id goes away with the call
    expect(text).not.toContain('role=app') // the native runtime's socket
    expect(text).toContain('#f4f1ea') // the literal stays
    if (!bytecode) expect(text).toMatch(/borderRadius:12,backgroundColor:'#f4f1ea'/)
  })
}
