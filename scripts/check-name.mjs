#!/usr/bin/env node
// Is the npm name ours? Passes when it is unpublished (404) or its repository points at this repo.
// Needs the network, so it is a separate script (`pnpm check:name`), not part of `pnpm test`. `node scripts/check-name.mjs <name>` checks another name.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'packages/mini-editor/package.json'), 'utf8'))
const name = process.argv[2] ?? pkg.name

/** github.com/owner/repo, whatever the URL form. */
export function normalize(url) {
  return String(url ?? '')
    .trim()
    .replace(/^git\+/, '')
    .replace(/^git@([^:]+):/, '$1/')
    .replace(/^[a-z+]+:\/\//i, '')
    .replace(/^[^@/]+@/, '')
    .replace(/\.git$/, '')
    .replace(/\/+$/, '')
    .toLowerCase()
}

function expected() {
  if (process.env.EXPECTED_REPO) return normalize(process.env.EXPECTED_REPO)
  const r = pkg.repository
  if (r) return normalize(typeof r === 'string' ? r : r.url)
  try {
    return normalize(execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))
  } catch {
    return 'github.com/qbeka/mini-editor'
  }
}

let out = ''
try {
  out = execFileSync('npm', ['view', name, 'repository.url', '--json'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
} catch (e) {
  const err = String(e.stdout ?? '') + String(e.stderr ?? '')
  if (/E404|404 Not Found|is not in this registry/i.test(err)) {
    console.log(`${name} is not published yet. The name is free.`)
    process.exit(0)
  }
  console.error(`Could not ask npm about ${name}:\n${err.trim()}`)
  process.exit(2)
}

const raw = out.trim() ? JSON.parse(out) : ''
const got = normalize(Array.isArray(raw) ? raw[raw.length - 1] : raw)
const want = expected()
if (got && got === want) {
  console.log(`${name} points at ${want}.`)
  process.exit(0)
}
console.error(`${name} is published by someone else: repository is ${got || 'not set'}, expected ${want}.`)
process.exit(1)
