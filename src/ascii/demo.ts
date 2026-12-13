// Procedural demo scene: a snowy night with pine trees, a moon and a lit path.
// Fully deterministic and seamlessly looping, so no asset files are needed.

export const DEMO_WIDTH = 640
export const DEMO_HEIGHT = 360
export const DEMO_DURATION = 8

export function rng(seed: number) {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Flake { x: number; y: number; r: number; k: number; amp: number; m: number; ph: number }
interface Star { x: number; y: number; r: number; m: number; ph: number }

const rand = rng(7)
const flakes: Flake[] = Array.from({ length: 220 }, () => {
  const depth = rand()
  return {
    x: rand() * DEMO_WIDTH,
    y: rand() * DEMO_HEIGHT,
    r: 0.8 + depth * 2.4,
    k: depth < 0.4 ? 1 : depth < 0.75 ? 2 : 3,
    amp: 4 + rand() * 14,
    m: rand() < 0.5 ? 1 : 2,
    ph: rand() * Math.PI * 2,
  }
})
const stars: Star[] = Array.from({ length: 70 }, () => ({
  x: rand() * DEMO_WIDTH,
  y: rand() * DEMO_HEIGHT * 0.5,
  r: 0.5 + rand() * 1.1,
  m: 1 + Math.floor(rand() * 3),
  ph: rand() * Math.PI * 2,
}))

let background: HTMLCanvasElement | null = null

function pine(ctx: CanvasRenderingContext2D, x: number, baseY: number, h: number, shade: number) {
  const w = h * 0.42
  const tiers = 4
  ctx.fillStyle = `rgb(${10 + shade}, ${30 + shade * 2}, ${48 + shade * 2})`
  ctx.fillRect(x - w * 0.05, baseY - h * 0.1, w * 0.1, h * 0.1)
  for (let i = 0; i < tiers; i++) {
    const top = baseY - h + (i * h * 0.78) / tiers
    const bottom = top + h * 0.38
    const half = w * (0.35 + (i * 0.65) / (tiers - 1)) * 0.5
    ctx.fillStyle = `rgb(${10 + shade}, ${34 + shade * 2}, ${52 + shade * 2})`
    ctx.beginPath()
    ctx.moveTo(x, top)
    ctx.lineTo(x + half, bottom)
    ctx.lineTo(x - half, bottom)
    ctx.closePath()
    ctx.fill()
    // snow cap on every tier
    ctx.fillStyle = 'rgba(220, 235, 255, 0.92)'
    ctx.beginPath()
    ctx.moveTo(x, top)
    ctx.lineTo(x + half * 0.62, top + (bottom - top) * 0.55)
    ctx.quadraticCurveTo(x + half * 0.2, top + (bottom - top) * 0.45, x, top + (bottom - top) * 0.62)
    ctx.quadraticCurveTo(x - half * 0.25, top + (bottom - top) * 0.42, x - half * 0.62, top + (bottom - top) * 0.55)
    ctx.closePath()
    ctx.fill()
  }
}

function buildBackground(): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = DEMO_WIDTH
  c.height = DEMO_HEIGHT
  const g = c.getContext('2d')!
  const W = DEMO_WIDTH
  const H = DEMO_HEIGHT
  const horizon = 205

  const sky = g.createLinearGradient(0, 0, 0, horizon)
  sky.addColorStop(0, '#040818')
  sky.addColorStop(0.55, '#14224f')
  sky.addColorStop(1, '#5a4a86')
  g.fillStyle = sky
  g.fillRect(0, 0, W, H)

  // moon with halo
  const mx = 470
  const my = 78
  const halo = g.createRadialGradient(mx, my, 10, mx, my, 130)
  halo.addColorStop(0, 'rgba(190, 215, 255, 0.55)')
  halo.addColorStop(1, 'rgba(190, 215, 255, 0)')
  g.fillStyle = halo
  g.fillRect(mx - 140, my - 140, 280, 280)
  g.fillStyle = '#f4f6ff'
  g.beginPath()
  g.arc(mx, my, 32, 0, Math.PI * 2)
  g.fill()
  g.fillStyle = 'rgba(150, 170, 215, 0.35)'
  for (const [dx, dy, r] of [[-10, -6, 7], [9, 8, 5], [-4, 14, 4]] as const) {
    g.beginPath()
    g.arc(mx + dx, my + dy, r, 0, Math.PI * 2)
    g.fill()
  }

  // distant ridges
  const ridge = (base: number, amp: number, col: string, seed: number) => {
    g.fillStyle = col
    g.beginPath()
    g.moveTo(0, H)
    for (let x = 0; x <= W; x += 8) {
      const y = base - amp * (0.55 * Math.sin(x * 0.011 + seed) + 0.3 * Math.sin(x * 0.027 + seed * 2.1) + 0.15 * Math.sin(x * 0.06 + seed))
      g.lineTo(x, y)
    }
    g.lineTo(W, H)
    g.closePath()
    g.fill()
  }
  ridge(horizon - 14, 34, '#6c7fb5', 1.2)
  ridge(horizon + 2, 24, '#8fa4d4', 3.4)

  // snow field
  const ground = g.createLinearGradient(0, horizon, 0, H)
  ground.addColorStop(0, '#c4d3f2')
  ground.addColorStop(1, '#5d6fa3')
  g.fillStyle = ground
  g.fillRect(0, horizon + 6, W, H - horizon)

  // lit path winding towards the cabin
  const path = g.createLinearGradient(0, horizon, 0, H)
  path.addColorStop(0, 'rgba(255, 214, 120, 0.95)')
  path.addColorStop(1, 'rgba(255, 168, 80, 0.55)')
  g.fillStyle = path
  g.beginPath()
  g.moveTo(322, horizon + 6)
  g.bezierCurveTo(330, 235, 400, 255, 360, 290)
  g.bezierCurveTo(330, 318, 270, 330, 250, H)
  g.lineTo(470, H)
  g.bezierCurveTo(470, 330, 420, 318, 430, 292)
  g.bezierCurveTo(445, 262, 360, 240, 334, horizon + 6)
  g.closePath()
  g.fill()
  // path edge shading
  g.strokeStyle = 'rgba(120, 90, 130, 0.35)'
  g.lineWidth = 2
  g.stroke()

  // cabin
  g.fillStyle = '#2a1d3a'
  g.fillRect(300, horizon - 24, 56, 30)
  g.fillStyle = '#3a2a4c'
  g.beginPath()
  g.moveTo(294, horizon - 22)
  g.lineTo(328, horizon - 50)
  g.lineTo(362, horizon - 22)
  g.closePath()
  g.fill()
  g.fillStyle = 'rgba(235, 245, 255, 0.95)'
  g.beginPath()
  g.moveTo(294, horizon - 22)
  g.lineTo(328, horizon - 50)
  g.lineTo(362, horizon - 22)
  g.lineTo(354, horizon - 22)
  g.lineTo(328, horizon - 42)
  g.lineTo(302, horizon - 22)
  g.closePath()
  g.fill()
  g.fillStyle = '#ffd36e'
  g.fillRect(312, horizon - 16, 12, 11)
  g.fillRect(334, horizon - 16, 12, 11)

  // pines: far to near
  const far = [40, 90, 150, 215, 260, 395, 440, 510, 575, 615]
  far.forEach((x, i) => pine(g, x, horizon + 14 + (i % 3) * 3, 52 + (i % 4) * 8, 6))
  pine(g, 60, 292, 150, 0)
  pine(g, 150, 318, 120, 0)
  pine(g, 580, 300, 160, 0)
  pine(g, 500, 326, 118, 0)
  pine(g, 18, 350, 190, 0)
  pine(g, 628, 352, 200, 0)

  // lantern post
  g.fillStyle = '#2b2236'
  g.fillRect(447, 262, 3, 62)
  g.fillRect(441, 258, 15, 6)
  return c
}

export function drawDemoScene(ctx: CanvasRenderingContext2D, t: number): void {
  if (!background) background = buildBackground()
  const u = (t / DEMO_DURATION) * Math.PI * 2
  ctx.globalCompositeOperation = 'source-over'
  ctx.drawImage(background, 0, 0)

  // twinkling stars
  for (const s of stars) {
    const a = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(u * s.m + s.ph))
    ctx.fillStyle = `rgba(255, 252, 235, ${a})`
    ctx.beginPath()
    ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2)
    ctx.fill()
  }

  // warm light: window and lantern pulse gently
  const pulse = 0.8 + 0.2 * Math.sin(u * 2)
  const lamp = ctx.createRadialGradient(449, 262, 2, 449, 262, 70)
  lamp.addColorStop(0, `rgba(255, 220, 130, ${0.85 * pulse})`)
  lamp.addColorStop(1, 'rgba(255, 190, 90, 0)')
  ctx.fillStyle = lamp
  ctx.fillRect(370, 190, 160, 150)
  ctx.fillStyle = '#fff2b8'
  ctx.beginPath()
  ctx.arc(449, 262, 5, 0, Math.PI * 2)
  ctx.fill()
  const win = ctx.createRadialGradient(328, 192, 2, 328, 192, 38)
  win.addColorStop(0, `rgba(255, 210, 110, ${0.6 * pulse})`)
  win.addColorStop(1, 'rgba(255, 190, 90, 0)')
  ctx.fillStyle = win
  ctx.fillRect(285, 150, 90, 80)

  // falling snow
  const span = DEMO_HEIGHT + 12
  for (const f of flakes) {
    const y = (((f.y + f.k * span * (t / DEMO_DURATION)) % span) + span) % span - 6
    const x = f.x + f.amp * Math.sin(u * f.m + f.ph)
    ctx.fillStyle = `rgba(255, 255, 255, ${0.55 + (f.r / 3.2) * 0.45})`
    ctx.beginPath()
    ctx.arc(x, y, f.r, 0, Math.PI * 2)
    ctx.fill()
  }
}
