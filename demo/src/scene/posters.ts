// Procedural poster art, drawn at runtime. Self-generated, so CC0 (see ASSETS.md).
import * as THREE from 'three'

const INK = '#141414'
const PAPER = '#f3efe6'
const PALETTES: string[][] = [
  ['#f5d90a', INK, PAPER],
  ['#ff5c8a', '#fff4e8', INK],
  ['#3db8f5', '#f5d90a', INK],
  [INK, '#f3efe6', '#ff5c35'],
  ['#2f6b4f', '#f2c6b4', PAPER],
  ['#ff7a1a', '#14213d', PAPER],
  [PAPER, INK, '#ff5c8a'],
  ['#c9e4ff', '#1d4ed8', PAPER],
  ['#ffd6e0', '#e11d48', INK],
  ['#e8f5c8', '#3f6212', INK],
  ['#111111', '#f5d90a', '#3db8f5'],
  ['#fde68a', '#7c2d12', PAPER],
]

function rng(seed: number) {
  let s = seed * 9301 + 49297
  return () => ((s = (s * 9301 + 49297) % 233280) / 233280)
}

const W = 384, H = 512

function draw(ctx: CanvasRenderingContext2D, i: number) {
  const r = rng(i + 7)
  const [bg, fg, ac] = PALETTES[i % PALETTES.length]
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, W, H)
  const kind = i % 8
  ctx.save()
  if (kind === 0) {
    // big numeral
    ctx.fillStyle = fg
    ctx.font = '800 330px "Inter Variable", Inter, sans-serif'
    ctx.textBaseline = 'alphabetic'
    ctx.fillText(String((i % 9) + 1).padStart(2, '0'), -18, H - 40)
  } else if (kind === 1) {
    // sun
    for (let k = 6; k > 0; k--) {
      ctx.fillStyle = k % 2 ? fg : ac
      ctx.beginPath()
      ctx.arc(W / 2, H * 0.58, k * 32, 0, Math.PI * 2)
      ctx.fill()
    }
  } else if (kind === 2) {
    // diagonal stripes
    ctx.translate(W / 2, H / 2)
    ctx.rotate(-0.5 + r() * 0.3)
    for (let k = -12; k < 12; k++) {
      ctx.fillStyle = k % 3 === 0 ? ac : fg
      ctx.fillRect(k * 40, -H, 18, H * 2)
    }
  } else if (kind === 3) {
    // halftone
    ctx.fillStyle = fg
    for (let y = 0; y < 17; y++)
      for (let x = 0; x < 13; x++) {
        const d = Math.hypot(x - 6, y - 9) / 10
        ctx.beginPath()
        ctx.arc(14 + x * 30, 14 + y * 30, Math.max(0.5, 13 * (1 - d)), 0, Math.PI * 2)
        ctx.fill()
      }
  } else if (kind === 4) {
    // overlapping discs
    ctx.globalCompositeOperation = 'multiply'
    for (let k = 0; k < 3; k++) {
      ctx.fillStyle = [fg, ac, '#f5d90a'][k]
      ctx.beginPath()
      ctx.arc(110 + k * 80, 200 + (k % 2) * 110, 120, 0, Math.PI * 2)
      ctx.fill()
    }
  } else if (kind === 5) {
    // grid of squares
    for (let y = 0; y < 5; y++)
      for (let x = 0; x < 4; x++) {
        ctx.fillStyle = (x + y + i) % 3 === 0 ? ac : (x + y) % 2 ? fg : bg
        ctx.fillRect(24 + x * 86, 40 + y * 86, 78, 78)
      }
  } else if (kind === 6) {
    // smooth Oklab gradient with dither, then a letter
    const g = ctx.createLinearGradient(0, 0, W, H)
    g.addColorStop(0, bg)
    g.addColorStop(1, ac)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, W, H)
    const img = ctx.getImageData(0, 0, W, H)
    for (let p = 0; p < img.data.length; p += 4) {
      const n = (r() - 0.5) * 6
      img.data[p] += n
      img.data[p + 1] += n
      img.data[p + 2] += n
    }
    ctx.putImageData(img, 0, 0)
    ctx.fillStyle = fg
    ctx.font = '700 300px "Inter Variable", Inter, sans-serif'
    ctx.fillText('ABCDEFGHJKMRSW'[i % 14], 40, H - 70)
  } else {
    // arcs
    ctx.strokeStyle = fg
    ctx.lineWidth = 22
    for (let k = 0; k < 6; k++) {
      ctx.beginPath()
      ctx.arc(0, H, 70 + k * 48, -Math.PI / 2, 0)
      ctx.stroke()
    }
    ctx.fillStyle = ac
    ctx.beginPath()
    ctx.arc(W - 90, 110, 52, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
  // small label strip
  ctx.fillStyle = kind === 0 || kind === 6 ? ac : fg
  ctx.font = '600 20px "Inter Variable", Inter, sans-serif'
  ctx.fillText(`No. ${String(i + 1).padStart(2, '0')}`, 22, 40)
  ctx.font = '500 16px "Geist Mono", monospace'
  ctx.fillText(['A', 'B', 'C', 'D'][i % 4] + ' / ' + (1 + (i % 12)), W - 92, 40)
}

let cache: THREE.Texture[] | null = null

export function posterTextures(n = 24): THREE.Texture[] {
  if (cache) return cache
  cache = []
  for (let i = 0; i < n; i++) {
    const c = document.createElement('canvas')
    c.width = W
    c.height = H
    draw(c.getContext('2d')!, i)
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    t.anisotropy = 4
    cache.push(t)
  }
  return cache
}

export function posterDataUrl(i: number) {
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  draw(c.getContext('2d')!, i)
  return c.toDataURL('image/png')
}
