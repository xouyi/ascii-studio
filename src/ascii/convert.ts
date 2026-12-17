// Image -> grid of glyph indices + colours. No per-cell objects are allocated.

import type { FrameSource } from './source'
import type { DitherMode } from './settings'
import { applyBuild } from './codeBuild'
import type { BuildState } from './codePanel'
import { stampTexts, type TextOverlay } from './textOverlay'

export const EMPTY_GLYPH = 0xffff

/** Glyphs drawn on edges, by direction: vertical, horizontal, rising and falling. */
export const EDGE_CHARS = ['|', '-', '/', '\\']

export interface EdgeOptions {
  /** 'over' keeps the shaded glyphs where there is no edge; 'only' blanks those cells. */
  mode: 'over' | 'only'
  /** 0..100, higher finds more (fainter) edges. */
  strength: number
  /** Ramp index of the first edge glyph (the length of the brightness ramp); the four EDGE_CHARS follow. */
  glyphBase: number
}

export interface ConvertOptions {
  cols: number
  /** Glyph width divided by glyph height of the chosen font. */
  charAspect: number
  /** Length of the brightness ramp (edge glyphs, which follow it in the render ramp, are not counted). */
  rampLength: number
  /** Outline mode; absent = off. */
  edge?: EdgeOptions
  brightness: number // -100..100
  contrast: number // -100..100
  gamma: number // 0.2..3
  saturation: number // 0..300 (percent)
  invert: boolean
  dither: DitherMode
  /** Pixels with alpha below this become empty cells. */
  alphaThreshold?: number
  /** Texts stamped into the grid after conversion; their characters have glyph indices from `base` (the ramp length before them). */
  text?: { overlays: TextOverlay[]; base: number }
  /** The code panel's build: hides and greys cells until the code that draws them is typed. Applied before the texts. */
  build?: BuildState
}

export interface AsciiFrame {
  cols: number
  rows: number
  /** Index into the render ramp (which ends with the edge glyphs when edge mode is on), or EMPTY_GLYPH. */
  glyph: Uint16Array
  /** r,g,b per cell after tone adjustments. */
  rgb: Uint8ClampedArray
  /** Adjusted luminance 0..255 per cell (before invert). */
  lum: Uint8Array
}

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]

export function rowsFor(cols: number, srcW: number, srcH: number, charAspect: number): number {
  return Math.max(1, Math.round(cols * (srcH / srcW) * charAspect))
}

/** Grids kept per source and frame while the column count changes (Audio FX): one entry per recent grid size. */
const GRAB_GRIDS_MAX = 6

/** Pixel reads of one source frame, by grid size; a different frame id empties it. Bounded to GRAB_GRIDS_MAX grids. */
class GrabCache {
  private map = new WeakMap<object, { id: number; grids: Map<string, Uint8ClampedArray> }>()
  get(source: object, id: number, grid: string): Uint8ClampedArray | undefined {
    const e = this.map.get(source)
    return e && e.id === id ? e.grids.get(grid) : undefined
  }
  set(source: object, id: number, grid: string, data: Uint8ClampedArray) {
    let e = this.map.get(source)
    if (!e || e.id !== id) this.map.set(source, (e = { id, grids: new Map() }))
    if (e.grids.size >= GRAB_GRIDS_MAX) e.grids.delete(e.grids.keys().next().value!)
    e.grids.set(grid, data)
  }
}
/** Downscaled source pixels per source, so an unchanged frame is read back from the canvas only once. */
const grabCache = new GrabCache()
/** The same for the 2x finer grid that edge detection reads. */
const fineCache = new GrabCache()

/** Edge threshold on the Sobel magnitude (grey levels per fine pixel) for a strength of 0..100. */
export function edgeThreshold(strength: number): number {
  const t = 1 - Math.min(100, Math.max(0, strength)) / 100
  return 5 + 75 * t * t
}

export class Converter {
  private canvas = document.createElement('canvas')
  private ctx = this.canvas.getContext('2d', { willReadFrequently: true })!
  private frame: AsciiFrame = { cols: 0, rows: 0, glyph: new Uint16Array(0), rgb: new Uint8ClampedArray(0), lum: new Uint8Array(0) }
  private luma = new Float32Array(0)
  // Edge detection scratch (only touched when edge mode is on).
  private fineCanvas: HTMLCanvasElement | null = null
  private fineL = new Uint8Array(0)
  private edgeMag = new Float32Array(0)
  private edgeDir = new Uint8Array(0)
  private cellPx = new Uint8ClampedArray(0)
  private lut = new Uint8ClampedArray(256)
  private lutKey = ''

  private ensure(cols: number, rows: number) {
    const n = cols * rows
    if (this.frame.glyph.length !== n) {
      this.frame = { cols, rows, glyph: new Uint16Array(n), rgb: new Uint8ClampedArray(n * 3), lum: new Uint8Array(n) }
      this.luma = new Float32Array(n)
    } else {
      this.frame.cols = cols
      this.frame.rows = rows
    }
    if (this.canvas.width !== cols || this.canvas.height !== rows) {
      this.canvas.width = cols
      this.canvas.height = rows
    }
  }

  private buildLut(o: ConvertOptions) {
    const key = `${o.brightness}|${o.contrast}|${o.gamma}`
    if (key === this.lutKey) return
    this.lutKey = key
    const cf = o.contrast >= 0 ? 1 + o.contrast / 50 : 1 + o.contrast / 100
    const bf = (o.brightness / 100) * 0.6
    const inv = 1 / Math.max(0.05, o.gamma)
    for (let v = 0; v < 256; v++) {
      let x = (v / 255 - 0.5) * cf + 0.5 + bf
      x = x < 0 ? 0 : x > 1 ? 1 : x
      this.lut[v] = Math.round(Math.pow(x, inv) * 255)
    }
  }

  /** Converts the source's current frame. The returned object is reused on the next call. */
  convert(source: Pick<FrameSource, 'width' | 'height' | 'draw' | 'frameId'>, o: ConvertOptions): AsciiFrame {
    const cols = Math.max(1, Math.round(o.cols))
    const rows = rowsFor(cols, source.width, source.height, o.charAspect)
    this.ensure(cols, rows)
    // Reading pixels back from a canvas is the slow part of converting. When the source says which
    // frame it shows, the same frame at the same grid size is read only once (sliders, presets).
    const id = source.frameId
    const key = `${cols}x${rows}`
    if (o.edge) {
      // Edges need the finer grid anyway; the cells are made from it rather than reading the source twice.
      const fine = this.grabFine(source, cols, rows, id)
      return this.fromPixels(this.shrink(fine, cols, rows), o, fine)
    }
    if (id !== undefined) {
      const hit = grabCache.get(source, id, key)
      if (hit) return this.fromPixels(hit, o)
    }
    const ctx = this.ctx
    ctx.clearRect(0, 0, cols, rows)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    source.draw(ctx, cols, rows)
    const data = ctx.getImageData(0, 0, cols, rows).data
    if (id !== undefined) grabCache.set(source, id, key, data)
    return this.fromPixels(data, o)
  }

  /** Averages every 2x2 block of the fine grid (alpha-weighted colour) into one cell pixel. */
  private shrink(fine: Uint8ClampedArray, cols: number, rows: number): Uint8ClampedArray {
    if (this.cellPx.length !== cols * rows * 4) this.cellPx = new Uint8ClampedArray(cols * rows * 4)
    const out = this.cellPx
    const W = cols * 2
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const a = (y * 2 * W + x * 2) * 4
        const b = a + W * 4
        const a0 = fine[a + 3]!
        const a1 = fine[a + 7]!
        const a2 = fine[b + 3]!
        const a3 = fine[b + 7]!
        const sa = a0 + a1 + a2 + a3
        const q = (y * cols + x) * 4
        if (sa === 0) {
          out[q] = out[q + 1] = out[q + 2] = out[q + 3] = 0
          continue
        }
        for (let c = 0; c < 3; c++) out[q + c] = (fine[a + c]! * a0 + fine[a + 4 + c]! * a1 + fine[b + c]! * a2 + fine[b + 4 + c]! * a3) / sa
        out[q + 3] = sa >> 2
      }
    }
    return out
  }

  /** Pixels of the source on a grid twice as fine as the cells (cached like the cell grid). */
  private grabFine(source: Pick<FrameSource, 'draw'>, cols: number, rows: number, id: number | undefined): Uint8ClampedArray {
    const key = `${cols}x${rows}`
    if (id !== undefined) {
      const hit = fineCache.get(source, id, key)
      if (hit) return hit
    }
    const c = (this.fineCanvas ??= document.createElement('canvas'))
    if (c.width !== cols * 2 || c.height !== rows * 2) {
      c.width = cols * 2
      c.height = rows * 2
    }
    const ctx = c.getContext('2d', { willReadFrequently: true })!
    ctx.clearRect(0, 0, c.width, c.height)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    source.draw(ctx, c.width, c.height)
    const data = ctx.getImageData(0, 0, c.width, c.height).data
    if (id !== undefined) fineCache.set(source, id, key, data)
    return data
  }

  /** Releases the canvas memory. */
  dispose() {
    this.canvas.width = this.canvas.height = 0
    if (this.fineCanvas) this.fineCanvas.width = this.fineCanvas.height = 0
  }

  /**
   * Exposed separately so tests can feed raw pixels. `fine` is the same picture on a 2x finer grid
   * (RGBA, 2*cols x 2*rows); without it edges are looked for on the cell grid itself.
   */
  fromPixels(data: Uint8ClampedArray, o: ConvertOptions, fine?: Uint8ClampedArray): AsciiFrame {
    const f = this.frame
    const { cols, rows } = f
    const n = cols * rows
    this.buildLut(o)
    const lut = this.lut
    const sat = o.saturation / 100
    const alphaMin = o.alphaThreshold ?? 40
    const luma = this.luma
    const levels = Math.max(1, o.rampLength - 1)

    for (let i = 0; i < n; i++) {
      const p = i * 4
      if (data[p + 3]! < alphaMin) {
        f.glyph[i] = EMPTY_GLYPH
        luma[i] = -1
        f.rgb[i * 3] = f.rgb[i * 3 + 1] = f.rgb[i * 3 + 2] = 0
        f.lum[i] = 0
        continue
      }
      let r = lut[data[p]!]!
      let g = lut[data[p + 1]!]!
      let b = lut[data[p + 2]!]!
      let l = 0.299 * r + 0.587 * g + 0.114 * b
      if (sat !== 1) {
        r = l + (r - l) * sat
        g = l + (g - l) * sat
        b = l + (b - l) * sat
      }
      f.rgb[i * 3] = r
      f.rgb[i * 3 + 1] = g
      f.rgb[i * 3 + 2] = b
      f.lum[i] = l
      const v = l / 255
      luma[i] = o.invert ? 1 - v : v
      f.glyph[i] = 0
    }

    if (o.dither === 'floyd') {
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const i = y * cols + x
          if (f.glyph[i] === EMPTY_GLYPH) continue
          const old = luma[i]!
          const c = old < 0 ? 0 : old > 1 ? 1 : old
          const idx = Math.round(c * levels)
          f.glyph[i] = idx
          const err = old - idx / levels
          if (x + 1 < cols && f.glyph[i + 1] !== EMPTY_GLYPH) luma[i + 1]! += err * (7 / 16)
          if (y + 1 < rows) {
            if (x > 0 && f.glyph[i + cols - 1] !== EMPTY_GLYPH) luma[i + cols - 1]! += err * (3 / 16)
            if (f.glyph[i + cols] !== EMPTY_GLYPH) luma[i + cols]! += err * (5 / 16)
            if (x + 1 < cols && f.glyph[i + cols + 1] !== EMPTY_GLYPH) luma[i + cols + 1]! += err * (1 / 16)
          }
        }
      }
    } else {
      const ordered = o.dither === 'ordered'
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const i = y * cols + x
          if (f.glyph[i] === EMPTY_GLYPH) continue
          let v = luma[i]!
          if (ordered) v += ((BAYER4[(y & 3) * 4 + (x & 3)]! + 0.5) / 16 - 0.5) / levels
          const c = v < 0 ? 0 : v > 1 ? 1 : v
          f.glyph[i] = Math.round(c * levels)
        }
      }
    }
    if (o.edge) this.applyEdges(fine ?? data, fine ? 2 : 1, o)
    if (o.build) applyBuild(f, o.build, EMPTY_GLYPH)
    if (o.text) stampTexts(f, o.text.overlays, o.text.base)
    return f
  }

  /**
   * Outline pass. Sobel on the adjusted luminance of a grid `k` times finer than the cells: each cell
   * takes the strongest gradient of its k*k pixels (summing would cancel the two sides of a thin
   * line). The gradient direction, corrected for the cell aspect, picks one of the four EDGE_CHARS; cells that are
   * not a local maximum across the line are dropped so outlines stay one cell thick.
   */
  private applyEdges(src: Uint8ClampedArray, k: number, o: ConvertOptions) {
    const edge = o.edge!
    const f = this.frame
    const { cols, rows } = f
    const W = cols * k
    const H = rows * k
    if (this.fineL.length !== W * H) this.fineL = new Uint8Array(W * H)
    if (this.edgeMag.length !== cols * rows) {
      this.edgeMag = new Float32Array(cols * rows)
      this.edgeDir = new Uint8Array(cols * rows)
    }
    const L = this.fineL
    const lut = this.lut
    const alphaMin = o.alphaThreshold ?? 40
    for (let i = 0, p = 0, n = W * H; i < n; i++, p += 4) {
      L[i] = src[p + 3]! < alphaMin ? 0 : 0.299 * lut[src[p]!]! + 0.587 * lut[src[p + 1]!]! + 0.114 * lut[src[p + 2]!]!
    }
    const mag = this.edgeMag
    const dir = this.edgeDir // low 2 bits: glyph, next 2 bits: direction of the gradient on the cell grid
    const aspect2 = o.charAspect * o.charAspect
    const thr = edgeThreshold(edge.strength)
    const thr2 = thr * thr * 16 // squared, in units of the raw Sobel sum (4x the grey step)
    mag.fill(0)
    const ks = k === 2 ? 1 : 0
    // Records the gradient (gx, gy) of a fine pixel in its cell when it is the strongest so far.
    const note = (gx: number, gy: number, c: number) => {
      const m2 = gx * gx + gy * gy
      if (m2 <= mag[c]!) return
      mag[c] = m2
      // Direction of the gradient on the cell grid (for suppression) and in the picture (for the glyph).
      const ax = gx < 0 ? -gx : gx
      const ay = gy < 0 ? -gy : gy
      const same = (gx < 0) === (gy < 0)
      const grid = ay * 0.4142 < ax ? (ax * 0.4142 < ay ? (same ? 2 : 3) : 0) : 1
      // In the picture the cell is taller than wide: a grid step down is `charAspect` of a step across.
      const ty2 = ay * ay * aspect2
      const ax2 = ax * ax
      const glyph = ty2 * 5.8284 < ax2 ? 0 : ax2 * 5.8284 < ty2 ? 1 : same ? 2 : 3
      dir[c] = glyph | (grid << 2)
    }
    for (let y = 0; y < H; y++) {
      const r0 = (y > 0 ? y - 1 : 0) * W
      const r1 = y * W
      const r2 = (y < H - 1 ? y + 1 : H - 1) * W
      const crow = (y >> ks) * cols
      for (let x = 0; x < W; x++) {
        const xm = x > 0 ? x - 1 : 0
        const xp = x < W - 1 ? x + 1 : W - 1
        const gx = L[r0 + xp]! + 2 * L[r1 + xp]! + L[r2 + xp]! - L[r0 + xm]! - 2 * L[r1 + xm]! - L[r2 + xm]!
        const gy = L[r2 + xm]! + 2 * L[r2 + x]! + L[r2 + xp]! - L[r0 + xm]! - 2 * L[r0 + x]! - L[r0 + xp]!
        if (gx * gx + gy * gy < thr2) continue
        note(gx, gy, crow + (x >> ks))
      }
    }
    // Suppress non-maxima across the line, then write the glyphs.
    const base = edge.glyphBase
    const only = edge.mode === 'only'
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x
        if (f.glyph[i] === EMPTY_GLYPH) continue
        const m = mag[i]!
        let keep = m > 0
        if (keep) {
          const d = (dir[i]! >> 2) & 3
          // Neighbours across the line: left/right, up/down, then the two diagonals.
          const dx = d === 1 ? 0 : d === 3 ? -1 : 1
          const dy = d === 0 ? 0 : 1
          const x1 = x - dx
          const x2 = x + dx
          const y1 = y - dy
          const y2 = y + dy
          const m1 = x1 >= 0 && x1 < cols && y1 >= 0 ? mag[y1 * cols + x1]! : 0
          const m2 = x2 >= 0 && x2 < cols && y2 < rows ? mag[y2 * cols + x2]! : 0
          keep = m >= m1 && m > m2
        }
        if (keep) f.glyph[i] = base + (dir[i]! & 3)
        else if (only) f.glyph[i] = 0
      }
    }
  }
}
