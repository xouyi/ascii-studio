// Finish: overlays drawn on the finished picture (grain, vignette, scanlines, paper, dust, age, light leak).
// Everything is canvas compositing with small cached assets, so a frame costs a handful of drawImage / fillRect calls.
// Works with an OffscreenCanvas (workers): no document. Random parts come from a seeded PRNG keyed by the frame's
// timeline time quantised to a step, so the same time gives the same picture in the preview and in every export.
// Framework-free.

import type { Settings } from './settings'

export interface FinishOptions {
  grain: number
  vignette: number
  scanlines: number
  paper: number
  dust: number
  age: number
  lightLeak: number
  /** Timeline seconds the frame is drawn for (0 for a still picture). */
  time: number
}

export const FINISH_KEYS = ['grain', 'vignette', 'scanlines', 'paper', 'dust', 'age', 'lightLeak'] as const
export type FinishKey = (typeof FINISH_KEYS)[number]

/** The Finish part of the settings as render options, or undefined while every slider is 0. */
export function finishOptions(s: Pick<Settings, FinishKey> & { fxTime?: number }): FinishOptions | undefined {
  const o: FinishOptions = {
    grain: s.grain ?? 0, vignette: s.vignette ?? 0, scanlines: s.scanlines ?? 0, paper: s.paper ?? 0,
    dust: s.dust ?? 0, age: s.age ?? 0, lightLeak: s.lightLeak ?? 0, time: s.fxTime ?? 0,
  }
  return finishActive(o) ? o : undefined
}

export function finishActive(o: Partial<Record<FinishKey, number>> | null | undefined): boolean {
  return !!o && FINISH_KEYS.some((k) => (o[k] ?? 0) > 0)
}

/** True when a Finish overlay changes with time (so the frame time matters). */
export function finishAnimated(o: Partial<Record<FinishKey, number>> | null | undefined): boolean {
  return !!o && ((o.grain ?? 0) > 0 || (o.scanlines ?? 0) > 0 || (o.dust ?? 0) > 0 || (o.lightLeak ?? 0) > 0)
}

/** `s` with `fxTime = t` when Finish is animated and the frame has no time yet; the same object otherwise. */
export function stampFinishTime(s: Settings, t: number): Settings {
  return s.fxTime === undefined && finishAnimated(s) && Number.isFinite(t) ? { ...s, fxTime: t } : s
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
type Surface = HTMLCanvasElement | OffscreenCanvas

function makeSurface(w: number, h: number): Surface {
  if (typeof document === 'undefined') return new OffscreenCanvas(w, h)
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}
const ctxOf = (c: Surface): Ctx => c.getContext('2d') as Ctx

// ------------------------------------------------------------------ deterministic noise

/** mulberry32: a small seeded PRNG, 0..1. */
function prng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Integer hash of a step number (and a salt), used as a PRNG seed. */
function hash(n: number, salt: number): number {
  let h = (Math.imul(n | 0, 0x9e3779b1) ^ Math.imul(salt | 0, 0x85ebca6b)) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b)
  return (h ^ (h >>> 16)) >>> 0
}

/** The step a time falls in at `rate` steps a second (the epsilon keeps i / 30 s on its own step). */
const stepOf = (t: number, rate: number) => Math.max(0, Math.floor((Number.isFinite(t) ? t : 0) * rate + 1e-6))

const GRAIN_RATE = 15
const DUST_RATE = 12
const GRAIN_TILES = 6
const GRAIN_SIZE = 256
const PAPER_SIZE = 512

// ------------------------------------------------------------------ cached assets (module state: one set per worker / thread)

let grainTiles: Surface[] | null = null
let paperTile: Surface | null = null
let blotchTile: Surface | null = null
let vignetteTile: Surface | null = null
let leakTile: Surface | null = null
let bandTile: Surface | null = null
const lineTiles = new Map<number, Surface>()
let scratch: Surface | null = null
/** Scratch of the read-back path (exports): a CPU-side canvas, since every frame is read back. */
let scratchRead: Surface | null = null
let alphaCopy: Surface | null = null

/** Film grain: RGBA tiles of white and black specks with random opacity (visible on dark and on light pictures). */
function makeGrainTiles(): Surface[] {
  const out: Surface[] = []
  for (let n = 0; n < GRAIN_TILES; n++) {
    const c = makeSurface(GRAIN_SIZE, GRAIN_SIZE)
    const cx = ctxOf(c)
    const img = cx.createImageData(GRAIN_SIZE, GRAIN_SIZE)
    const d = img.data
    const rnd = prng(hash(n + 1, 11))
    for (let i = 0; i < d.length; i += 4) {
      // Sum of two uniforms: bell-shaped, so most specks are faint.
      const a = (rnd() + rnd()) * 0.5
      const v = rnd() < 0.5 ? 0 : 255
      d[i] = d[i + 1] = d[i + 2] = v
      d[i + 3] = Math.round(a * a * 255 * 0.9)
    }
    cx.putImageData(img, 0, 0)
    out.push(c)
  }
  return out
}

/** Draws `fn` at the tile position and the wrapped positions, so the tile repeats without a seam. */
function wrapped(size: number, x: number, y: number, r: number, fn: (x: number, y: number) => void) {
  const xs = [x]
  const ys = [y]
  if (x < r) xs.push(x + size)
  if (x > size - r) xs.push(x - size)
  if (y < r) ys.push(y + size)
  if (y > size - r) ys.push(y - size)
  for (const xx of xs) for (const yy of ys) fn(xx, yy)
}

/** Paper: a seamless tile of fine tooth, fibres and soft blotches (transparent, so it works on any background). */
function makePaperTile(): Surface {
  const S = PAPER_SIZE
  const c = makeSurface(S, S)
  const cx = ctxOf(c)
  const rnd = prng(0xa11ce)
  // Fine tooth.
  const img = cx.createImageData(S, S)
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    const dark = rnd() < 0.55
    d[i] = dark ? 70 : 255
    d[i + 1] = dark ? 52 : 250
    d[i + 2] = dark ? 34 : 236
    d[i + 3] = Math.round(rnd() * rnd() * 70)
  }
  cx.putImageData(img, 0, 0)
  // Soft blotches.
  for (let i = 0; i < 46; i++) {
    const x = rnd() * S
    const y = rnd() * S
    const r = 18 + rnd() * 80
    const dark = rnd() < 0.55
    wrapped(S, x, y, r, (xx, yy) => {
      const g = cx.createRadialGradient(xx, yy, 0, xx, yy, r)
      g.addColorStop(0, dark ? 'rgba(112,82,44,0.09)' : 'rgba(255,248,228,0.10)')
      g.addColorStop(1, dark ? 'rgba(112,82,44,0)' : 'rgba(255,248,228,0)')
      cx.fillStyle = g
      cx.fillRect(xx - r, yy - r, r * 2, r * 2)
    })
  }
  // Fibres: short curved hairs, dark and pale.
  cx.lineCap = 'round'
  for (let i = 0; i < 520; i++) {
    const x = rnd() * S
    const y = rnd() * S
    const len = 6 + rnd() * 30
    const ang = rnd() * Math.PI * 2
    const bend = (rnd() - 0.5) * 1.6
    const dark = rnd() < 0.6
    cx.strokeStyle = dark ? `rgba(80,58,34,${0.10 + rnd() * 0.16})` : `rgba(255,251,240,${0.16 + rnd() * 0.2})`
    cx.lineWidth = 0.6 + rnd() * 0.7
    wrapped(S, x, y, len, (xx, yy) => {
      cx.beginPath()
      cx.moveTo(xx, yy)
      cx.quadraticCurveTo(xx + Math.cos(ang + bend) * len * 0.6, yy + Math.sin(ang + bend) * len * 0.6, xx + Math.cos(ang) * len, yy + Math.sin(ang) * len)
      cx.stroke()
    })
  }
  return c
}

/** A small smooth value-noise image (neutral grey around 128), stretched over the picture for slow unevenness. */
function makeBlotchTile(): Surface {
  const N = 24
  const c = makeSurface(N, N)
  const cx = ctxOf(c)
  const img = cx.createImageData(N, N)
  const rnd = prng(0xb10b)
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.round(128 + (rnd() - 0.5) * 120)
    img.data[i] = v
    img.data[i + 1] = Math.round(v * 0.96)
    img.data[i + 2] = Math.round(v * 0.88)
    img.data[i + 3] = 255
  }
  cx.putImageData(img, 0, 0)
  return c
}

function radialTile(size: number, stops: [number, string][]): Surface {
  const c = makeSurface(size, size)
  const cx = ctxOf(c)
  const g = cx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  for (const [at, col] of stops) g.addColorStop(at, col)
  cx.fillStyle = g
  cx.fillRect(0, 0, size, size)
  return c
}

/** Square tile with a clear middle and dark corners; stretched over a picture it follows the picture's shape. */
function makeVignetteTile(): Surface {
  const size = 256
  const c = makeSurface(size, size)
  const cx = ctxOf(c)
  const g = cx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size * 0.7071)
  g.addColorStop(0, 'rgba(8,5,2,0)')
  g.addColorStop(0.42, 'rgba(8,5,2,0)')
  g.addColorStop(0.7, 'rgba(8,5,2,0.45)')
  g.addColorStop(1, 'rgba(8,5,2,0.95)')
  cx.fillStyle = g
  cx.fillRect(0, 0, size, size)
  return c
}

function makeLeakTile(): Surface {
  return radialTile(256, [
    [0, 'rgba(255,205,110,1)'],
    [0.22, 'rgba(255,140,50,0.85)'],
    [0.55, 'rgba(225,50,25,0.38)'],
    [1, 'rgba(170,20,10,0)'],
  ])
}

/** A vertical strip: transparent, a soft bright core, transparent (the slow band of a rolling CRT). */
function makeBandTile(): Surface {
  const c = makeSurface(2, 128)
  const cx = ctxOf(c)
  const g = cx.createLinearGradient(0, 0, 0, 128)
  g.addColorStop(0, 'rgba(255,255,255,0)')
  g.addColorStop(0.5, 'rgba(255,255,255,0.11)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  cx.fillStyle = g
  cx.fillRect(0, 0, 2, 128)
  return c
}

/** One scan line period: a dark part with soft edges and a clear part. */
function lineTile(period: number): Surface {
  let t = lineTiles.get(period)
  if (t) return t
  if (lineTiles.size >= 6) lineTiles.clear()
  t = makeSurface(1, period)
  const cx = ctxOf(t)
  const g = cx.createLinearGradient(0, 0, 0, period)
  g.addColorStop(0, 'rgba(0,0,0,0)')
  g.addColorStop(0.35, 'rgba(0,0,0,0.85)')
  g.addColorStop(0.75, 'rgba(0,0,0,0.85)')
  g.addColorStop(1, 'rgba(0,0,0,0)')
  cx.fillStyle = g
  cx.fillRect(0, 0, 1, period)
  lineTiles.set(period, t)
  return t
}

/** Releases every cached asset (a worker's or thread's renderer is being disposed). */
export function releaseFinish(): void {
  for (const s of [...(grainTiles ?? []), paperTile, blotchTile, vignetteTile, leakTile, bandTile, scratch, scratchRead, alphaCopy, ...lineTiles.values()]) {
    if (s) s.width = s.height = 0
  }
  grainTiles = null
  paperTile = blotchTile = vignetteTile = leakTile = bandTile = scratch = scratchRead = alphaCopy = null
  lineTiles.clear()
}

/** A scratch surface of exactly w x h (reused; at most one per use). */
function sized(cur: Surface | null, w: number, h: number): Surface {
  if (!cur) return makeSurface(w, h)
  if (cur.width !== w || cur.height !== h) {
    cur.width = w
    cur.height = h
  }
  return cur
}

// ------------------------------------------------------------------ the overlays

const k01 = (v: number) => (v > 0 ? Math.min(100, v) / 100 : 0)

function drawAge(ctx: Ctx, W: number, H: number, k: number) {
  // Lifted blacks: nothing stays darker than a warm brown.
  ctx.globalCompositeOperation = 'lighten'
  ctx.globalAlpha = 1
  ctx.fillStyle = `rgb(${Math.round(38 * k)},${Math.round(30 * k)},${Math.round(21 * k)})`
  ctx.fillRect(0, 0, W, H)
  // Sepia: the picture keeps its light and dark, takes a brown hue.
  ctx.globalCompositeOperation = 'color'
  ctx.globalAlpha = Math.min(1, k * 1.15) * 0.62
  ctx.fillStyle = '#b07a42'
  ctx.fillRect(0, 0, W, H)
  // Faded: lower contrast, warm cast.
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = 0.16 * k
  ctx.fillStyle = '#d9c39a'
  ctx.fillRect(0, 0, W, H)
  ctx.globalCompositeOperation = 'multiply'
  ctx.globalAlpha = 0.16 * k
  ctx.fillStyle = '#ffe2b0'
  ctx.fillRect(0, 0, W, H)
}

function drawPaper(ctx: Ctx, W: number, H: number, k: number, u: number) {
  paperTile ??= makePaperTile()
  blotchTile ??= makeBlotchTile()
  // Slow unevenness over the whole sheet.
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.globalCompositeOperation = 'soft-light'
  ctx.globalAlpha = Math.min(1, k * 1.1)
  ctx.drawImage(blotchTile, 0, 0, W, H)
  // Tooth, fibres and blotches.
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = Math.min(1, k * 1.35)
  const size = PAPER_SIZE * Math.min(5, Math.max(0.6, u * 0.8))
  for (let y = 0; y < H; y += size) for (let x = 0; x < W; x += size) ctx.drawImage(paperTile, x, y, size, size)
  // A warm tone that comes in over the upper half of the slider.
  const warm = Math.max(0, (k - 0.35) / 0.65)
  if (warm > 0) {
    ctx.globalCompositeOperation = 'multiply'
    ctx.globalAlpha = 0.5 * warm
    ctx.fillStyle = '#f7e6c2'
    ctx.fillRect(0, 0, W, H)
    // Dark pictures become dark card: a little cream in the shadows.
    ctx.globalCompositeOperation = 'source-over'
    ctx.globalAlpha = 0.1 * warm
    ctx.fillStyle = '#e8dcc0'
    ctx.fillRect(0, 0, W, H)
  }
}

function drawLeak(ctx: Ctx, W: number, H: number, k: number, t: number) {
  leakTile ??= makeLeakTile()
  const far = Math.max(W, H)
  ctx.globalCompositeOperation = 'screen'
  ctx.imageSmoothingEnabled = true
  // A warm glow on the left edge that wanders up and down, a fainter red one on the right edge.
  const r1 = far * (0.62 + 0.08 * Math.sin(t * 0.37 + 1))
  const y1 = H * (0.5 + 0.34 * Math.sin(t * 0.21))
  ctx.globalAlpha = Math.min(1, k * (0.8 + 0.2 * Math.sin(t * 0.9)))
  ctx.drawImage(leakTile, -r1 * 0.9, y1 - r1, r1 * 2, r1 * 2)
  const r2 = far * (0.42 + 0.06 * Math.sin(t * 0.29 + 2))
  const y2 = H * (0.5 + 0.38 * Math.sin(t * 0.17 + 2.4))
  ctx.globalAlpha = Math.min(1, k * 0.55 * (0.75 + 0.25 * Math.sin(t * 0.7 + 1)))
  ctx.drawImage(leakTile, W - r2 * 1.1, y2 - r2, r2 * 2, r2 * 2)
}

function drawVignette(ctx: Ctx, W: number, H: number, k: number) {
  vignetteTile ??= makeVignetteTile()
  ctx.globalCompositeOperation = 'source-over'
  ctx.imageSmoothingEnabled = true
  ctx.globalAlpha = k
  ctx.drawImage(vignetteTile, 0, 0, W, H)
}

function drawScanlines(ctx: Ctx, W: number, H: number, k: number, t: number) {
  const period = Math.max(2, Math.round(H / 150))
  const tile = lineTile(period)
  // The lines creep down slowly (one line period every two seconds).
  const off = (t * period * 0.5) % period
  const pattern = ctx.createPattern(tile as CanvasImageSource, 'repeat')
  if (pattern) {
    ctx.globalCompositeOperation = 'source-over'
    ctx.globalAlpha = Math.min(1, k * 0.7)
    ctx.save()
    ctx.translate(0, off - period)
    ctx.fillStyle = pattern
    ctx.fillRect(0, 0, W, H + period * 2)
    ctx.restore()
  }
  // A wide soft band rolling down the picture.
  bandTile ??= makeBandTile()
  const bh = H * 0.32
  const y = (((t * 0.07) % 1.4) - 0.2) * H - bh / 2
  ctx.globalCompositeOperation = 'screen'
  ctx.imageSmoothingEnabled = true
  ctx.globalAlpha = Math.min(1, k * 1.3)
  ctx.drawImage(bandTile, 0, y, W, bh)
}

function drawGrain(ctx: Ctx, W: number, H: number, k: number, t: number, u: number) {
  grainTiles ??= makeGrainTiles()
  const step = stepOf(t, GRAIN_RATE)
  const tile = grainTiles[hash(step, 3) % GRAIN_TILES]!
  const size = GRAIN_SIZE * Math.min(8, Math.max(0.8, u))
  // Every step starts the pattern somewhere else, so no two steps show the same specks in the same place.
  const rnd = prng(hash(step, 5))
  const ox = -rnd() * size
  const oy = -rnd() * size
  ctx.globalCompositeOperation = 'source-over'
  ctx.imageSmoothingEnabled = true
  ctx.globalAlpha = Math.min(1, k * 0.65)
  for (let y = oy; y < H; y += size) for (let x = ox; x < W; x += size) ctx.drawImage(tile, x, y, size, size)
}

function drawDust(ctx: Ctx, W: number, H: number, k: number, t: number, u: number) {
  const step = stepOf(t, DUST_RATE)
  const rnd = prng(hash(step, 7))
  const light = 'rgba(244,236,214,'
  const dark = 'rgba(20,14,8,'
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = 1
  ctx.lineCap = 'round'
  // Specks: a handful per frame, few of them big.
  const specks = Math.round(4 + 70 * k * (0.6 + 0.4 * rnd()))
  for (let i = 0; i < specks; i++) {
    const x = rnd() * W
    const y = rnd() * H
    const r = u * (0.8 + 3 * rnd() * rnd()) * (0.8 + 0.7 * k)
    ctx.fillStyle = (rnd() < 0.5 ? light : dark) + (0.45 + 0.45 * rnd()) + ')'
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
  }
  // Hairs: thin curls, now and then.
  const hairs = rnd() < 0.2 + 0.8 * k ? Math.round(1 + 4 * k * rnd()) : 0
  for (let i = 0; i < hairs; i++) {
    const x = rnd() * W
    const y = rnd() * H
    const len = u * (18 + 50 * rnd())
    const ang = rnd() * Math.PI * 2
    ctx.strokeStyle = (rnd() < 0.5 ? light : dark) + (0.5 + 0.35 * rnd()) + ')'
    ctx.lineWidth = Math.max(0.8, u * 1.1)
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.bezierCurveTo(
      x + Math.cos(ang + 1) * len * 0.6, y + Math.sin(ang + 1) * len * 0.6,
      x + Math.cos(ang - 1) * len * 0.9, y + Math.sin(ang - 1) * len * 0.5,
      x + Math.cos(ang) * len, y + Math.sin(ang) * len,
    )
    ctx.stroke()
  }
  // Vertical scratches: a long thin line on some frames, a pale one mostly.
  const scratches = rnd() < 0.2 + 0.75 * k ? (rnd() < 0.7 * k ? 2 : 1) : 0
  for (let i = 0; i < scratches; i++) {
    const x = rnd() * W
    const y0 = rnd() * H * 0.5
    const y1 = y0 + H * (0.25 + 0.75 * rnd())
    ctx.strokeStyle = (rnd() < 0.75 ? light : dark) + (0.25 + 0.4 * rnd()) + ')'
    ctx.lineWidth = Math.max(0.8, u * (0.8 + rnd() * 0.9))
    ctx.beginPath()
    ctx.moveTo(x, y0)
    ctx.lineTo(x + (rnd() - 0.5) * u * 3, y1)
    ctx.stroke()
  }
}

/** Draws every active overlay onto the finished picture in `ctx` (a W x H canvas). Transparent areas stay transparent. */
export function applyFinish(ctx: Ctx, W: number, H: number, f: FinishOptions, transparent: boolean): void {
  const t = Number.isFinite(f.time) ? f.time : 0
  const u = Math.max(W, H) / 1000
  let mask: Surface | null = null
  if (transparent) {
    // Remember where the picture is, and cut every overlay back to that afterwards.
    alphaCopy = sized(alphaCopy, W, H)
    const m = ctxOf(alphaCopy)
    m.globalCompositeOperation = 'copy'
    m.drawImage(ctx.canvas as CanvasImageSource, 0, 0)
    mask = alphaCopy
  }
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.filter = 'none'
  if (f.age > 0) drawAge(ctx, W, H, k01(f.age))
  if (f.paper > 0) drawPaper(ctx, W, H, k01(f.paper), u)
  if (f.lightLeak > 0) drawLeak(ctx, W, H, k01(f.lightLeak), t)
  if (f.vignette > 0) drawVignette(ctx, W, H, k01(f.vignette))
  if (f.scanlines > 0) drawScanlines(ctx, W, H, k01(f.scanlines), t)
  if (f.grain > 0) drawGrain(ctx, W, H, k01(f.grain), t, u)
  if (f.dust > 0) drawDust(ctx, W, H, k01(f.dust), t, u)
  if (mask) {
    ctx.globalCompositeOperation = 'destination-in'
    ctx.globalAlpha = 1
    ctx.drawImage(mask as CanvasImageSource, 0, 0)
  }
  ctx.restore()
}

/**
 * Overlays on an opaque RGBA picture (`data`, W x H) for a preview worker: the result stays on the GPU side as an
 * ImageBitmap (no read-back). Worker only (needs OffscreenCanvas.transferToImageBitmap).
 */
export function finishToBitmap(data: Uint8ClampedArray, W: number, H: number, f: FinishOptions): ImageBitmap {
  scratch = sized(scratch, W, H)
  const cx = ctxOf(scratch)
  cx.globalCompositeOperation = 'copy'
  cx.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, W, H), 0, 0)
  applyFinish(cx, W, H, f, false)
  return (scratch as OffscreenCanvas).transferToImageBitmap()
}

/**
 * Overlays on an opaque RGBA picture (`data`, W x H, changed in place): for the software renderer, which has no canvas.
 * The picture goes through a scratch canvas and back.
 */
export function applyFinishToPixels(data: Uint8ClampedArray, W: number, H: number, f: FinishOptions): void {
  const fresh = !scratchRead
  scratchRead = sized(scratchRead, W, H)
  const cx = (fresh ? scratchRead.getContext('2d', { willReadFrequently: true }) : scratchRead.getContext('2d')) as Ctx
  cx.globalCompositeOperation = 'copy'
  cx.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, W, H), 0, 0)
  applyFinish(cx, W, H, f, false)
  data.set(cx.getImageData(0, 0, W, H).data)
}

// ------------------------------------------------------------------ quick picks

export interface FinishPick {
  id: string
  label: string
  /** Every Finish slider; the pick is not stored itself, it is "selected" while the sliders equal it. */
  values: Record<FinishKey, number>
}

const pick = (id: string, label: string, v: Partial<Record<FinishKey, number>>): FinishPick => ({
  id, label, values: { grain: 0, vignette: 0, scanlines: 0, paper: 0, dust: 0, age: 0, lightLeak: 0, ...v },
})

export const FINISH_PICKS: FinishPick[] = [
  pick('none', 'None', {}),
  pick('oldphoto', 'Old photo', { age: 75, grain: 35, vignette: 55, paper: 30, dust: 35 }),
  pick('paper', 'Paper', { paper: 85, age: 20, vignette: 15 }),
  pick('newsprint', 'Newsprint', { paper: 45, grain: 70, age: 25, dust: 10 }),
  pick('vhs', 'VHS', { scanlines: 55, grain: 45, vignette: 25 }),
  pick('crt', 'CRT', { scanlines: 85, vignette: 60, grain: 15 }),
  pick('8mm', '8 mm film', { grain: 45, dust: 70, vignette: 45, age: 40, lightLeak: 50 }),
]

/** The id of the quick pick the sliders equal, or 'custom'. */
export function matchFinishPick(s: Record<FinishKey, number>): string {
  return FINISH_PICKS.find((p) => FINISH_KEYS.every((k) => p.values[k] === s[k]))?.id ?? 'custom'
}
