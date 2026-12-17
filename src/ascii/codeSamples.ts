export const CODE_SAMPLES: readonly { label: string; file: string; code: string }[] = [
  {
    label: 'Particles',
    file: 'particle_field.ts',
    code: `// Drifting particle field rendered as ASCII density
const W = 96
const H = 54
const COUNT = 420
const DRAG = 0.985
const GRAVITY = 0.012
const RAMP = ' .:-=+*#%@'

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  life: number
}

function rand(a: number, b: number) {
  return a + Math.random() * (b - a)
}

function spawn(): Particle {
  return {
    x: rand(0, W),
    y: rand(0, H),
    vx: rand(-0.3, 0.3),
    vy: rand(-0.6, 0),
    life: rand(40, 160),
  }
}

function makeField(): Particle[] {
  return Array.from({ length: COUNT }, spawn)
}

function swirl(p: Particle, t: number) {
  // gentle curl so the paths bend instead of falling straight
  const a = Math.sin(p.y * 0.12 + t * 0.02)
  const b = Math.cos(p.x * 0.09 - t * 0.017)
  p.vx += a * 0.02
  p.vy += b * 0.02 - GRAVITY
}

function step(ps: Particle[], t: number) {
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i]
    swirl(p, t)
    p.vx *= DRAG
    p.vy *= DRAG
    p.x += p.vx
    p.y += p.vy
    p.life -= 1
    const out = p.x < 0 || p.x >= W || p.y < 0 || p.y >= H
    if (p.life <= 0 || out) ps[i] = spawn()
  }
}

function splat(grid: Float32Array, p: Particle) {
  const gx = Math.floor(p.x)
  const gy = Math.floor(p.y)
  const k = Math.min(1, p.life / 60)
  grid[gy * W + gx] += 0.35 * k
}

function toChar(v: number) {
  const i = Math.min(RAMP.length - 1, Math.floor(v * RAMP.length))
  return RAMP[i]
}

export function frame(ps: Particle[], t: number) {
  const grid = new Float32Array(W * H)
  step(ps, t)
  for (const p of ps) splat(grid, p)
  let s = ''
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) s += toChar(grid[y * W + x])
    s += '\\n'
  }
  return s
}
`,
  },
  {
    label: 'Landscape',
    file: 'ridge_lines.ts',
    code: `// Layered mountain ridges with a low sun, drawn as ASCII
const W = 120
const H = 60
const LAYERS = 5
const SUN_X = 0.72
const SUN_R = 0.09
const SKY = ' .,:;'
const ROCK = '=+*#%@'

function hash(n: number) {
  const s = Math.sin(n * 127.1) * 43758.5453
  return s - Math.floor(s)
}

function noise(x: number) {
  const i = Math.floor(x)
  const f = x - i
  const u = f * f * (3 - 2 * f)
  return hash(i) * (1 - u) + hash(i + 1) * u
}

function fbm(x: number) {
  let sum = 0
  let amp = 0.5
  let freq = 1
  for (let o = 0; o < 4; o++) {
    sum += amp * noise(x * freq)
    amp *= 0.5
    freq *= 2
  }
  return sum
}

function ridge(x: number, layer: number) {
  // far layers sit higher and flatter, near layers are tall
  const base = 0.35 + layer * 0.1
  const rough = 0.25 - layer * 0.03
  return base + fbm(x * 0.05 + layer * 9.3) * rough
}

function sky(x: number, y: number) {
  const dx = x / W - SUN_X
  const dy = y / H - 0.42
  const d = Math.sqrt(dx * dx + dy * dy)
  const glow = Math.max(0, 1 - d / SUN_R)
  const grad = 1 - y / H
  const v = Math.min(0.99, glow + grad * 0.3)
  return SKY[Math.floor(v * SKY.length)]
}

function rock(layer: number, depth: number) {
  // nearer layers use darker, denser characters
  const v = (layer + depth) / (LAYERS + 1)
  return ROCK[Math.min(ROCK.length - 1, Math.floor(v * ROCK.length))]
}

function pixel(x: number, y: number) {
  for (let l = LAYERS - 1; l >= 0; l--) {
    const top = (1 - ridge(x, l)) * H
    if (y >= top) return rock(l, (y - top) / H)
  }
  return sky(x, y)
}

export function render() {
  const rows: string[] = []
  for (let y = 0; y < H; y++) {
    let row = ''
    for (let x = 0; x < W; x++) row += pixel(x, y)
    rows.push(row)
  }
  return rows.join('\\n')
}
`,
  },
  {
    label: 'Portrait',
    file: 'face_light.ts',
    code: `// Soft portrait lighting turned into an ASCII luminance map
const W = 80
const H = 64
const GAMMA = 0.8
const KEY = { x: -0.5, y: -0.6, z: 0.62 }
const RAMP = ' .\\'^",:;Il!i><~+_-?][}{1)(|tjxnuczXUCQ0Z#MW&8%@'

type Vec = { x: number; y: number; z: number }

function clamp(v: number, lo = 0, hi = 1) {
  return Math.max(lo, Math.min(hi, v))
}

function norm(v: Vec): Vec {
  const m = Math.hypot(v.x, v.y, v.z) || 1
  return { x: v.x / m, y: v.y / m, z: v.z / m }
}

function dot(a: Vec, b: Vec) {
  return a.x * b.x + a.y * b.y + a.z * b.z
}

function inEllipse(u: number, v: number, rx: number, ry: number) {
  return (u * u) / (rx * rx) + (v * v) / (ry * ry) <= 1
}

function headNormal(u: number, v: number): Vec {
  // treat the head as an ellipsoid: z follows from x and y
  const z = Math.sqrt(Math.max(0, 1 - u * u * 1.6 - v * v * 1.1))
  return norm({ x: u * 1.6, y: v * 1.1, z })
}

function eyes(u: number, v: number) {
  const l = inEllipse(u + 0.28, v + 0.12, 0.1, 0.045)
  const r = inEllipse(u - 0.28, v + 0.12, 0.1, 0.045)
  return l || r ? 0.15 : 1
}

function shade(u: number, v: number) {
  if (!inEllipse(u, v, 0.62, 0.9)) return 0.05
  const n = headNormal(u, v)
  const lit = Math.max(0, dot(n, norm(KEY)))
  return Math.pow(lit, GAMMA) * eyes(u, v)
}

function toChar(v: number) {
  // ramp runs light to dark, so a lit pixel gets a dense character
  const i = Math.floor(clamp(v) * (RAMP.length - 1))
  return RAMP[i]
}

export function portrait() {
  let out = ''
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = (x / W - 0.5) * 2
      const v = (y / H - 0.5) * 2
      out += toChar(shade(u, v))
    }
    out += '\\n'
  }
  return out
}
`,
  },
]
