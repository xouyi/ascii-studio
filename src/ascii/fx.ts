// Sound-driven effects, framework-free (runs under Bun).
//
// Two kinds:
//  - colour effects (hue shift, flash, invert flash) work on colours: `applyColorFx` on the per-cell colour array that
//    `cellColors` produces and `fxHex` on the background colour, so every renderer and the HTML / SVG export get them;
//  - geometric effects (zoom, shake, RGB split) work on pixels: `applyPixelFx` on an RGBA buffer, once, in place, after
//    the picture (bloom included) is drawn. Zero work and zero allocation when every effect is 0.
// Nothing here reads a clock or a random source: shake depends only on the time it is given.

// ---------------------------------------------------------------- colour effects

export interface ColorFx {
  /** 0..360 degrees (360 = unchanged). */
  hue?: number
  /** 0..100: percent of the way to white. */
  flash?: number
  /** 0..100: percent of the way to the inverted colour. */
  invertFlash?: number
}

/** Whether any colour effect changes colours. */
export function colorFxActive(o: ColorFx): boolean {
  return hueAngle(o.hue) !== 0 || (o.flash ?? 0) > 0 || (o.invertFlash ?? 0) > 0
}

function hueAngle(h: number | undefined): number {
  if (typeof h !== 'number' || !Number.isFinite(h)) return 0
  const a = ((h % 360) + 360) % 360
  return a < 1e-9 || a > 360 - 1e-9 ? 0 : a
}

/** Rotation about the grey axis (1,1,1) of RGB space; a pure primary rotated 120 degrees becomes the next primary exactly. */
function hueMatrix(deg: number): Float64Array {
  const a = (deg * Math.PI) / 180
  const c = Math.cos(a)
  const k = (1 - c) / 3
  const s = Math.sqrt(1 / 3) * Math.sin(a)
  return Float64Array.of(c + k, k - s, k + s, k + s, c + k, k - s, k - s, k + s, c + k)
}

const unit = (v: number | undefined) => (typeof v === 'number' && v > 0 ? Math.min(1, v / 100) : 0)

/** Applies hue, invert flash and flash (in that order) to `rgb` (r, g, b per cell) in place. */
export function applyColorFx(rgb: Uint8ClampedArray, cells: number, o: ColorFx): void {
  const deg = hueAngle(o.hue)
  const inv = unit(o.invertFlash)
  const fl = unit(o.flash)
  if (deg === 0 && inv === 0 && fl === 0) return
  const m = deg !== 0 ? hueMatrix(deg) : null
  const m0 = m ? m[0]! : 1, m1 = m ? m[1]! : 0, m2 = m ? m[2]! : 0
  const m3 = m ? m[3]! : 0, m4 = m ? m[4]! : 1, m5 = m ? m[5]! : 0
  const m6 = m ? m[6]! : 0, m7 = m ? m[7]! : 0, m8 = m ? m[8]! : 1
  for (let i = 0, p = 0; i < cells; i++, p += 3) {
    let r = rgb[p]!
    let g = rgb[p + 1]!
    let b = rgb[p + 2]!
    if (m) {
      const nr = m0 * r + m1 * g + m2 * b
      const ng = m3 * r + m4 * g + m5 * b
      const nb = m6 * r + m7 * g + m8 * b
      r = nr < 0 ? 0 : nr > 255 ? 255 : nr
      g = ng < 0 ? 0 : ng > 255 ? 255 : ng
      b = nb < 0 ? 0 : nb > 255 ? 255 : nb
    }
    if (inv > 0) {
      r += (255 - 2 * r) * inv
      g += (255 - 2 * g) * inv
      b += (255 - 2 * b) * inv
    }
    if (fl > 0) {
      r += (255 - r) * fl
      g += (255 - g) * fl
      b += (255 - b) * fl
    }
    rgb[p] = r
    rgb[p + 1] = g
    rgb[p + 2] = b
  }
}

/** A "#rrggbb" colour with the colour effects applied (the background follows the glyphs). Same string back when nothing applies. */
export function fxHex(hex: string, o: ColorFx): string {
  if (!colorFxActive(o)) return hex
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return hex
  const n = parseInt(m[1]!, 16)
  const px = Uint8ClampedArray.of((n >> 16) & 255, (n >> 8) & 255, n & 255)
  applyColorFx(px, 1, o)
  return `#${((px[0]! << 16) | (px[1]! << 8) | px[2]!).toString(16).padStart(6, '0')}`
}

// ---------------------------------------------------------------- pixel effects

/** Geometric effects as stored on the render options (cell-relative, so they scale with the output size). */
export interface FxOptions {
  /** 0..25: percent the picture is scaled up around its centre. */
  zoom: number
  /** 0..100: displacement, 100 = SHAKE_CELLS cells. */
  shake: number
  /** Timeline seconds; selects the shake direction. */
  shakeTime: number
  /** 0..100: red and blue offset, 100 = SPLIT_CELLS cells each. */
  rgbSplit: number
}

/** Largest shake (cells, measured in cell heights, both axes). */
export const SHAKE_CELLS = 1.5
/** Largest RGB split (cell widths) of each of red and blue. */
export const SPLIT_CELLS = 1.5
/** Shake changes direction this many times a second (one step per 30 fps video frame). */
export const SHAKE_RATE = 30

export function fxActive(fx: FxOptions | null | undefined): fx is FxOptions {
  return !!fx && (fx.zoom > 0 || fx.shake > 0 || fx.rgbSplit > 0)
}

const frac = (v: number) => v - Math.floor(v)

/**
 * Unit-disc direction of the shake at `time`: a golden-ratio sequence in angle (consecutive steps point far apart)
 * and a plastic-constant sequence in length (0.55..1). Pure function of the 1/30 s step the time falls in.
 */
export function shakeDirection(time: number): [number, number] {
  const idx = Number.isFinite(time) ? Math.max(0, Math.floor(time * SHAKE_RATE)) : 0
  const angle = frac(idx * 0.6180339887498949 + 0.17) * 2 * Math.PI
  const len = 0.55 + 0.45 * frac(idx * 0.7548776662466927 + 0.31)
  return [Math.cos(angle) * len, Math.sin(angle) * len]
}

/** Effects in pixels. */
export interface PixelFx {
  /** >= 1 */
  scale: number
  /** Where the picture's content moves to, px. */
  dx: number
  dy: number
  /** Red moves right by this, blue left, px. */
  split: number
}

/** Pixel parameters for a layout (cell size in px), or null when nothing would change. */
export function resolveFx(fx: FxOptions | null | undefined, cellW: number, cellH: number): PixelFx | null {
  if (!fxActive(fx)) return null
  const zoom = fx.zoom > 0 ? Math.min(25, fx.zoom) : 0
  const sh = fx.shake > 0 ? Math.min(100, fx.shake) / 100 : 0
  const sp = fx.rgbSplit > 0 ? Math.min(100, fx.rgbSplit) / 100 : 0
  const [ux, uy] = shakeDirection(fx.shakeTime)
  const p: PixelFx = {
    scale: 1 + zoom / 100,
    dx: ux * sh * SHAKE_CELLS * cellH,
    dy: uy * sh * SHAKE_CELLS * cellH,
    split: sp * SPLIT_CELLS * cellW,
  }
  return p.scale === 1 && p.dx === 0 && p.dy === 0 && p.split === 0 ? null : p
}

// Scratch, grown on demand and reused by every call (module state: one per worker / thread).
let scratch = new Uint8ClampedArray(0)
let colIdx: Int32Array[] = [new Int32Array(0), new Int32Array(0), new Int32Array(0)]
let colWt: Uint16Array[] = [new Uint16Array(0), new Uint16Array(0), new Uint16Array(0)]

/**
 * Column tables for one colour channel: the left source pixel of every output column (-1 = outside the picture) and
 * the weight (0..256) of its right neighbour. Output x shows the source at (x - shift - cx - dx) / scale + cx.
 */
function fillAxis(idx: Int32Array, wt: Uint16Array, n: number, shift: number, d: number, scale: number, nearest: boolean): void {
  const c = (n - 1) / 2
  for (let x = 0; x < n; x++) {
    const s = (x - shift - c - d) / scale + c
    if (nearest) {
      const r = Math.round(s)
      idx[x] = s < -0.5 || s >= n - 0.5 ? -1 : r < 0 ? 0 : r > n - 1 ? n - 1 : r
      wt[x] = 0
    } else if (s < -0.5 || s > n - 0.5) {
      idx[x] = -1
      wt[x] = 0
    } else {
      const v = s < 0 ? 0 : s > n - 1 ? n - 1 : s
      let i = Math.floor(v)
      let w = Math.round((v - i) * 256)
      if (i >= n - 1) {
        i = n - 1
        w = 0
      }
      idx[x] = i
      wt[x] = w
    }
  }
}

/** Blends channel `sh` (0, 8 or 16) of two horizontal neighbours on two rows. Weights 0..256. */
function bil(a: number, b: number, c: number, d: number, wx: number, wy: number, sh: number): number {
  const top = ((a >>> sh) & 255) * (256 - wx) + ((b >>> sh) & 255) * wx
  const bot = ((c >>> sh) & 255) * (256 - wx) + ((d >>> sh) & 255) * wx
  return (top * (256 - wy) + bot * wy) >> 16
}

/**
 * Zoom, shake and RGB split in one pass over `data` (RGBA, W x H, modified in place; byteOffset must be a multiple of 4).
 * `bg` (r, g, b) fills what a shake or split uncovers; with `transparent` that area is transparent black instead and
 * the alpha channel is carried along, with nearest-neighbour sampling (no fringes). Zoom alone never samples outside.
 * Call `resolveFx` first and skip this when it returns null.
 */
export function applyPixelFx(
  data: Uint8ClampedArray,
  W: number,
  H: number,
  p: PixelFx,
  bg: readonly [number, number, number],
  transparent: boolean,
): void {
  const n = W * H
  if (n === 0 || data.length < n * 4) return
  if (scratch.length < n * 4) scratch = new Uint8ClampedArray(n * 4)
  scratch.set(data.length === n * 4 ? data : data.subarray(0, n * 4))
  const src = new Uint32Array(scratch.buffer, 0, n)
  const dst = new Uint32Array(data.buffer, data.byteOffset, n)
  if (colIdx[0]!.length < W) {
    colIdx = [new Int32Array(W), new Int32Array(W), new Int32Array(W)]
    colWt = [new Uint16Array(W), new Uint16Array(W), new Uint16Array(W)]
  }
  const nearest = transparent || p.scale === 1
  // Nearest sampling snaps the displacement to whole pixels, so shake without zoom is an exact shift.
  const dx = nearest ? Math.round(p.dx) : p.dx
  const dy = nearest ? Math.round(p.dy) : p.dy
  const split = nearest ? Math.round(p.split) : p.split
  const hasSplit = split !== 0
  const [ig, ir, ib] = [colIdx[1]!, colIdx[0]!, colIdx[2]!]
  const [wg, wr, wb] = [colWt[1]!, colWt[0]!, colWt[2]!]
  fillAxis(ig, wg, W, 0, dx, p.scale, nearest)
  if (hasSplit) {
    fillAxis(ir, wr, W, split, dx, p.scale, nearest)
    fillAxis(ib, wb, W, -split, dx, p.scale, nearest)
  }
  const bgWord = transparent ? 0 : (0xff000000 | (bg[2] << 16) | (bg[1] << 8) | bg[0]) >>> 0
  const bgR = bg[0], bgG = bg[1], bgB = bg[2]
  const cy = (H - 1) / 2
  for (let y = 0; y < H; y++) {
    const o = y * W
    const s = (y - cy - dy) / p.scale + cy
    if (s < -0.5 || (nearest ? s >= H - 0.5 : s > H - 0.5)) {
      dst.fill(bgWord, o, o + W)
      continue
    }
    if (nearest) {
      const yi = Math.min(H - 1, Math.max(0, Math.round(s)))
      const r0 = yi * W
      if (!hasSplit) {
        for (let x = 0; x < W; x++) {
          const i = ig[x]!
          dst[o + x] = i < 0 ? bgWord : src[r0 + i]!
        }
      } else {
        for (let x = 0; x < W; x++) {
          const i = ig[x]!
          const vg = i < 0 ? bgWord : src[r0 + i]!
          const j = ir[x]!
          const vr = j < 0 ? bgWord : src[r0 + j]!
          const k = ib[x]!
          const vb = k < 0 ? bgWord : src[r0 + k]!
          dst[o + x] = ((vg & 0xff00ff00) | (vr & 0xff) | (vb & 0xff0000)) >>> 0
        }
      }
      continue
    }
    const v = s < 0 ? 0 : s > H - 1 ? H - 1 : s
    let yi = Math.floor(v)
    let wy = Math.round((v - yi) * 256)
    if (yi >= H - 1) {
      yi = H - 1
      wy = 0
    }
    const r0 = yi * W
    const r1 = (yi + 1 < H ? yi + 1 : yi) * W
    if (!hasSplit) {
      for (let x = 0; x < W; x++) {
        const i = ig[x]!
        if (i < 0) {
          dst[o + x] = bgWord
          continue
        }
        const j = i + 1 < W ? i + 1 : i
        const a = src[r0 + i]!, b = src[r0 + j]!, c = src[r1 + i]!, d = src[r1 + j]!
        const w = wg[x]!
        const iw = 256 - w
        // Red and blue share one word (two 16-bit lanes), green another; 8.8 fixed point, rounded down to 8 bits between the passes.
        const tRB = (((a & 0xff00ff) * iw + (b & 0xff00ff) * w) >>> 8) & 0xff00ff
        const bRB = (((c & 0xff00ff) * iw + (d & 0xff00ff) * w) >>> 8) & 0xff00ff
        const tG = ((((a >>> 8) & 255) * iw + ((b >>> 8) & 255) * w) >>> 8) & 255
        const bG = ((((c >>> 8) & 255) * iw + ((d >>> 8) & 255) * w) >>> 8) & 255
        const rb = (((tRB * (256 - wy) + bRB * wy) >>> 8) & 0xff00ff)
        const gg = (tG * (256 - wy) + bG * wy) >> 8
        dst[o + x] = (0xff000000 | rb | (gg << 8)) >>> 0
      }
    } else {
      for (let x = 0; x < W; x++) {
        let r = bgR, g = bgG, b = bgB
        let i = ig[x]!
        if (i >= 0) {
          const j = i + 1 < W ? i + 1 : i
          g = bil(src[r0 + i]!, src[r0 + j]!, src[r1 + i]!, src[r1 + j]!, wg[x]!, wy, 8)
        }
        i = ir[x]!
        if (i >= 0) {
          const j = i + 1 < W ? i + 1 : i
          r = bil(src[r0 + i]!, src[r0 + j]!, src[r1 + i]!, src[r1 + j]!, wr[x]!, wy, 0)
        }
        i = ib[x]!
        if (i >= 0) {
          const j = i + 1 < W ? i + 1 : i
          b = bil(src[r0 + i]!, src[r0 + j]!, src[r1 + i]!, src[r1 + j]!, wb[x]!, wy, 16)
        }
        dst[o + x] = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0
      }
    }
  }
}

/** Frees the scratch buffers (a renderer being disposed). */
export function releaseFxScratch(): void {
  scratch = new Uint8ClampedArray(0)
  colIdx = [new Int32Array(0), new Int32Array(0), new Int32Array(0)]
  colWt = [new Uint16Array(0), new Uint16Array(0), new Uint16Array(0)]
}
