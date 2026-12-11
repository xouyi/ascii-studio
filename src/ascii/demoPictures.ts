// Procedural still pictures for the "Picture sequence" demo: drawn on a canvas, handed out as real PNG files so the
// demo goes through the normal file and sequence path. Deterministic, no assets, no sound.

import { DEMO_HEIGHT as H, DEMO_WIDTH as W, drawDemoScene } from './demo'

function rng(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Ctx = CanvasRenderingContext2D

function vgrad(ctx: Ctx, stops: [number, string][], y0 = 0, y1 = H) {
  const g = ctx.createLinearGradient(0, y0, 0, y1)
  for (const [o, c] of stops) g.addColorStop(o, c)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H)
}

function glowDisc(ctx: Ctx, x: number, y: number, r: number, inner: string, outer: string) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, inner)
  g.addColorStop(1, outer)
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
}

/** The snowy night scene at one moment. */
function night(ctx: Ctx) {
  drawDemoScene(ctx, 1.5)
}

/** The same scene later, hue-rotated into a cold green-violet sky. */
function nightAurora(ctx: Ctx) {
  const tmp = document.createElement('canvas')
  tmp.width = W
  tmp.height = H
  drawDemoScene(tmp.getContext('2d')!, 5.5)
  ctx.filter = 'hue-rotate(110deg) saturate(1.5) brightness(1.15)'
  ctx.drawImage(tmp, 0, 0)
  ctx.filter = 'none'
}

function sunset(ctx: Ctx) {
  vgrad(ctx, [[0, '#1a0b3d'], [0.35, '#8a2b6d'], [0.6, '#ff6a3d'], [0.78, '#ffd27a'], [1, '#ffe9b0']])
  glowDisc(ctx, W * 0.62, H * 0.62, 150, 'rgba(255,245,200,1)', 'rgba(255,200,120,0)')
  ctx.fillStyle = '#fff4cf'
  ctx.beginPath()
  ctx.arc(W * 0.62, H * 0.62, 38, 0, Math.PI * 2)
  ctx.fill()
  const rand = rng(11)
  const layers: [string, number, number, number][] = [
    ['#5b2a63', 0.62, 70, 0.012],
    ['#34174a', 0.72, 85, 0.02],
    ['#120a24', 0.84, 100, 0.03],
  ]
  for (const [col, base, amp, f] of layers) {
    const ph = rand() * 10
    ctx.fillStyle = col
    ctx.beginPath()
    ctx.moveTo(0, H)
    for (let x = 0; x <= W; x += 4) {
      const y = H * base - amp * (0.5 + 0.5 * Math.sin(x * f + ph)) * (0.55 + 0.45 * Math.sin(x * f * 2.3 + ph * 1.7)) - Math.abs(Math.sin(x * f * 5 + ph)) * 14
      ctx.lineTo(x, y)
    }
    ctx.lineTo(W, H)
    ctx.closePath()
    ctx.fill()
  }
}

function city(ctx: Ctx) {
  vgrad(ctx, [[0, '#07031a'], [0.55, '#2b0f5c'], [1, '#e0407f']])
  const rand = rng(23)
  for (let i = 0; i < 60; i++) {
    ctx.fillStyle = `rgba(255,255,255,${0.3 + rand() * 0.6})`
    ctx.fillRect(rand() * W, rand() * H * 0.5, 1.5, 1.5)
  }
  glowDisc(ctx, W * 0.2, H * 0.3, 60, 'rgba(255,240,255,1)', 'rgba(255,240,255,0)')
  let x = -10
  while (x < W) {
    const w = 34 + rand() * 54
    const h = 70 + rand() * 190
    const top = H - h
    ctx.fillStyle = '#0a0618'
    ctx.fillRect(x, top, w, h)
    ctx.fillStyle = '#150b2e'
    ctx.fillRect(x + w - 6, top, 6, h)
    for (let wy = top + 10; wy < H - 8; wy += 12) {
      for (let wx = x + 6; wx < x + w - 10; wx += 10) {
        if (rand() < 0.45) {
          ctx.fillStyle = rand() < 0.7 ? '#ffd86b' : '#7ff3ff'
          ctx.fillRect(wx, wy, 5, 6)
        }
      }
    }
    if (rand() < 0.35) {
      ctx.fillStyle = '#0a0618'
      ctx.fillRect(x + w / 2 - 1, top - 22, 2, 22)
      ctx.fillStyle = '#ff3b6b'
      ctx.fillRect(x + w / 2 - 2, top - 24, 4, 4)
    }
    x += w + 2 + rand() * 6
  }
}

function planet(ctx: Ctx) {
  ctx.fillStyle = '#02030a'
  ctx.fillRect(0, 0, W, H)
  const rand = rng(5)
  for (let i = 0; i < 120; i++) {
    ctx.fillStyle = `rgba(255,255,255,${0.25 + rand() * 0.75})`
    const s = rand() < 0.1 ? 2 : 1
    ctx.fillRect(rand() * W, rand() * H, s, s)
  }
  const cx = W * 0.5
  const cy = H * 0.52
  const r = 118
  // The back half of the ring, then the planet, then the front half.
  const ring = (front: boolean) => {
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(-0.28)
    for (const [rx, ry, wd, col] of [[205, 46, 14, 'rgba(255,214,150,0.9)'], [235, 54, 7, 'rgba(255,190,120,0.7)'], [172, 38, 5, 'rgba(255,240,210,0.8)']] as const) {
      ctx.strokeStyle = col
      ctx.lineWidth = wd
      ctx.beginPath()
      ctx.ellipse(0, 0, rx, ry, 0, front ? 0 : Math.PI, front ? Math.PI : Math.PI * 2)
      ctx.stroke()
    }
    ctx.restore()
  }
  ring(false)
  const g = ctx.createRadialGradient(cx - 45, cy - 45, 10, cx, cy, r)
  g.addColorStop(0, '#ffe2a8')
  g.addColorStop(0.5, '#d9803a')
  g.addColorStop(1, '#3a1208')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.clip()
  for (let i = 0; i < 9; i++) {
    ctx.fillStyle = `rgba(${i % 2 ? '120,50,20' : '255,220,170'},0.22)`
    const y = cy - r + 14 + i * 26 + Math.sin(i * 1.7) * 6
    ctx.fillRect(cx - r, y, r * 2, 10 + (i % 3) * 5)
  }
  ctx.restore()
  ring(true)
}

const SCENES: { name: string; draw: (ctx: Ctx) => void }[] = [
  { name: 'night', draw: night },
  { name: 'sunset', draw: sunset },
  { name: 'city', draw: city },
  { name: 'planet', draw: planet },
  { name: 'aurora', draw: nightAurora },
]

/** Five distinct pictures as PNG files (in the order they play). */
export async function createDemoPictures(): Promise<File[]> {
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  const out: File[] = []
  for (const [i, s] of SCENES.entries()) {
    ctx.clearRect(0, 0, W, H)
    s.draw(ctx)
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'))
    if (!blob) throw new Error('The picture could not be drawn.')
    out.push(new File([blob], `${i + 1}-${s.name}.png`, { type: 'image/png' }))
  }
  return out
}
