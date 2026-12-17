// Canvas renderer: glyph atlas + colour grid for colour/tint modes, row strings for mono,
// optional cheap bloom made from blurred, down-scaled copies of the text layer.

import { EMPTY_GLYPH, type AsciiFrame } from './convert'
import { applyColorFx, applyPixelFx, colorFxActive, releaseFxScratch, resolveFx, type FxOptions } from './fx'
import { applyFinish, applyFinishToPixels, releaseFinish, type FinishOptions } from './finish'
import { hexToRgb, type ColorMode } from './settings'
import { drawCodePanel } from './codeDraw'
import type { CodeFrame } from './codePanel'
import { drawTexts } from './textDraw'
import type { TextOverlay } from './textOverlay'
import { blendWatermark } from './watermark'

export interface RenderOptions {
  /**
   * Every glyph the frame's indices refer to: the brightness ramp, then (only in edge mode) the four
   * edge glyphs. Pass this to `frameToText` and the markup exports.
   */
  ramp: string[]
  /** Index in `ramp` of the first edge glyph; the brightness ramp is `ramp.slice(0, edgeFrom)`. Absent when edge mode is off. */
  edgeFrom?: number
  /** Set while a text is on the grid: `ramp` ends with the text's glyphs from index `from`, drawn in `color` whatever the colour mode. */
  text?: { from: number; color: string }
  /** Whether the picture is inverted; tint colours of edge glyphs follow the cell luminance. */
  invert?: boolean
  fontFamily: string
  /** Natural font size in CSS px (scale 1). */
  fontSize: number
  bold: boolean
  colorMode: ColorMode
  monoColor: string
  paletteStops: string[]
  /** 0..100: dark cells are lifted to at least this brightness in colour mode. */
  minBrightness: number
  vivid: number
  bgColor: string
  transparentBg: boolean
  /** 0..100 */
  glow: number
  /** 0..100: widens the bloom radius (up to 3x) and lifts its strength a little. Absent / 0 = as before. */
  glowSpread?: number
  /** Colour effects, applied to the cell colours (see cellColors) and, by buildOptions, to bgColor. */
  hue?: number
  flash?: number
  invertFlash?: number
  /** Zoom, shake and RGB split: a pixel post-process on the finished picture (see fx.ts). */
  fx?: FxOptions
  /** Overlay-mode texts, drawn on the finished picture (after Audio FX, before Finish overlays; see textDraw.ts). */
  overlays?: TextOverlay[]
  /** The code panel, drawn on the finished picture right after the overlay texts. */
  code?: { frame: CodeFrame }
  /** Finish overlays (grain, vignette, ...), drawn last on the finished picture. Absent while all are 0 (see finish.ts). */
  finish?: FinishOptions
  /**
   * The BASE grid, set only while the frame has a different grid (Audio FX moved the column count). The canvas keeps the
   * size the base grid has at this scale and the frame's cells share it, so the output size never changes.
   */
  baseGrid?: { cols: number; rows: number }
}

/** Bloom radius multiplier and strength multiplier for a glow spread of 0..100. */
function spreadFactors(o: Pick<RenderOptions, 'glowSpread'>): [number, number] {
  const sp = o.glowSpread && o.glowSpread > 0 ? Math.min(1, o.glowSpread / 100) : 0
  return [1 + 2 * sp, 1 + 0.4 * sp]
}

export interface Layout {
  width: number
  height: number
  cellW: number
  cellH: number
  /** Set only when the grid is fitted to a base canvas (see RenderOptions.baseGrid): the font size in px the glyphs are drawn with. */
  fontPx?: number
}

const LINE_HEIGHT = 1
/** Glyph-mask sets kept per renderer (one per recent grid size while the columns follow the sound). */
const ATLAS_CACHE_MAX = 12
const MAX_SIDE = 8192
let measureCtx: CanvasRenderingContext2D | null = null

function getMeasureCtx(): CanvasRenderingContext2D {
  if (!measureCtx) measureCtx = makeCanvas().getContext('2d')!
  return measureCtx
}

function fontString(size: number, bold: boolean, family: string): string {
  return `${bold ? 700 : 400} ${size}px ${family}`
}

/** Advance of 'M' in the current font; a font that reports none (broken or empty) gets a typical monospace width, never 0 or NaN. */
function mWidth(ctx: CanvasRenderingContext2D, size: number): number {
  const w = ctx.measureText('M').width
  return Number.isFinite(w) && w > 0 ? w : size * 0.6
}

/** Glyph width / glyph height of the font (cell aspect used to avoid stretched output). */
export function measureCharAspect(family: string, bold: boolean): number {
  const ctx = getMeasureCtx()
  ctx.font = fontString(100, bold, family)
  return mWidth(ctx, 100) / (100 * LINE_HEIGHT)
}

function luminanceOf(hex: string): number {
  const [r, g, b] = hexToRgb(hex)
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255
}

function makeGradientLut(stops: string[]): Uint8ClampedArray {
  const rgb = stops.map(hexToRgb)
  const lut = new Uint8ClampedArray(256 * 3)
  const segs = Math.max(1, rgb.length - 1)
  for (let i = 0; i < 256; i++) {
    const t = (i / 255) * segs
    const s = Math.min(segs - 1, Math.floor(t))
    const k = t - s
    const a = rgb[s]!
    const b = rgb[Math.min(rgb.length - 1, s + 1)]!
    lut[i * 3] = a[0] + (b[0] - a[0]) * k
    lut[i * 3 + 1] = a[1] + (b[1] - a[1]) * k
    lut[i * 3 + 2] = a[2] + (b[2] - a[2]) * k
  }
  return lut
}

/** A scratch canvas; an OffscreenCanvas inside a worker, where there is no document. */
function makeCanvas(): HTMLCanvasElement {
  if (typeof document === 'undefined') return new OffscreenCanvas(2, 2) as unknown as HTMLCanvasElement
  return document.createElement('canvas')
}

export type LayoutOptions = Pick<RenderOptions, 'fontFamily' | 'fontSize' | 'bold' | 'baseGrid'>

/**
 * Pixel size of the canvas for a grid of cells at the given scale. Needs no Renderer or canvas. With `baseGrid` that
 * differs from the frame's grid the canvas is the base grid's natural size (so it never changes with the frame's
 * columns) and the cells are stretched to share it exactly: cellW = width / cols, cellH = height / rows, no gap and no
 * remainder. The glyph size then follows the cells (the mean of what fits their width and their height), so the text
 * stays crisp at every grid and the shapes stay within about 3 % of natural.
 */
export function layoutFor(frame: Pick<AsciiFrame, 'cols' | 'rows'>, o: LayoutOptions, scale: number): Layout {
  const m = getMeasureCtx()
  const size = o.fontSize * scale
  m.font = fontString(size, o.bold, o.fontFamily)
  const cellW = mWidth(m, size)
  const cellH = size * LINE_HEIGHT
  const grid = o.baseGrid ?? frame
  let width = Math.ceil(grid.cols * cellW)
  let height = Math.ceil(grid.rows * cellH)
  width += width % 2
  height += height % 2
  if (o.baseGrid && (frame.cols !== o.baseGrid.cols || frame.rows !== o.baseGrid.rows)) {
    const cw = width / frame.cols
    const ch = height / frame.rows
    return { width, height, cellW: cw, cellH: ch, fontPx: (cw / (cellW / size) + ch / LINE_HEIGHT) / 2 }
  }
  return { width, height, cellW, cellH }
}

/** Largest scale that keeps the canvas within browser limits. */
export function maxScaleFor(frame: Pick<AsciiFrame, 'cols' | 'rows'>, o: LayoutOptions): number {
  const l = layoutFor(frame, o, 1)
  return Math.max(0.1, Math.min(MAX_SIDE / l.width, MAX_SIDE / l.height))
}

/** Non-empty cells of a frame (the HUD's `letters`). */
const countLetters = (frame: AsciiFrame) => frame.glyph.reduce((n, g) => n + (g === EMPTY_GLYPH ? 0 : 1), 0)

export class Renderer {
  readonly ctx: CanvasRenderingContext2D
  private layer = makeCanvas()
  private lctx = this.layer.getContext('2d')!
  private cellRgb = new Uint8ClampedArray(0)
  private layerImg: ImageData | null = null
  private masks: Uint8Array[] = []
  private glow1 = makeCanvas()
  private glow2 = makeCanvas()
  private atlas = makeCanvas()
  /** Scratch for the pixel path's overlay texts (one per renderer). */
  private textCanvas: HTMLCanvasElement | null = null
  private atlasKey = ''
  private atlasFamily = ''
  private atlasCellW = 0
  private atlasCellH = 0
  /** Glyph masks of the most recent sizes (LRU, at most ATLAS_CACHE_MAX): a column count that comes back reuses its masks. */
  private atlasCache = new Map<string, { aw: number; ah: number; masks: Uint8Array[] }>()
  layout: Layout = { width: 0, height: 0, cellW: 0, cellH: 0 }

  constructor(readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!
  }

  /** Releases the pixel memory of every scratch canvas (the output canvas is left to its owner). */
  dispose() {
    for (const c of [this.layer, this.glow1, this.glow2, this.atlas, this.textCanvas]) if (c) c.width = c.height = 0
    this.textCanvas = null
    this.layerImg = null
    this.masks = []
    this.atlasKey = ''
    this.atlasFamily = ''
    this.atlasCache.clear()
    this.softGeom = ''
    this.softAll = []
    this.softPasses = []
    releaseFxScratch()
    releaseFinish()
    this.outBuf = new Uint8ClampedArray(0)
  }

  /** Pixel size the canvas will have for this frame at the given scale. */
  computeLayout(frame: Pick<AsciiFrame, 'cols' | 'rows'>, o: RenderOptions, scale: number): Layout {
    return layoutFor(frame, o, scale)
  }

  /** Largest scale that keeps the canvas within browser limits. */
  maxScale(frame: Pick<AsciiFrame, 'cols' | 'rows'>, o: RenderOptions): number {
    return maxScaleFor(frame, o)
  }

  private buildAtlas(o: RenderOptions, size: number, cellW: number, cellH: number) {
    // Cell sizes are part of the key: a fitted grid has the same font size family but its own cell size.
    const family = `${o.bold}|${o.fontFamily}|${o.ramp.join('')}`
    const key = `${size.toFixed(3)}|${cellW.toFixed(3)}|${cellH.toFixed(3)}|${family}`
    if (key === this.atlasKey) return
    this.atlasKey = key
    // A new font, weight or glyph list makes every cached size useless.
    if (family !== this.atlasFamily) {
      this.atlasFamily = family
      this.atlasCache.clear()
    }
    const hit = this.atlasCache.get(key)
    if (hit) {
      this.atlasCache.delete(key)
      this.atlasCache.set(key, hit)
      this.atlasCellW = hit.aw
      this.atlasCellH = hit.ah
      this.masks = hit.masks
      return
    }
    const aw = Math.ceil(cellW) + 2
    const ah = Math.ceil(cellH) + 2
    this.atlasCellW = aw
    this.atlasCellH = ah
    this.atlas.width = aw * o.ramp.length
    this.atlas.height = ah
    const a = this.atlas.getContext('2d')!
    a.clearRect(0, 0, this.atlas.width, this.atlas.height)
    a.font = fontString(size, o.bold, o.fontFamily)
    a.fillStyle = '#fff'
    a.textBaseline = 'middle'
    a.textAlign = 'center'
    o.ramp.forEach((ch, i) => {
      if (ch !== ' ') a.fillText(ch, i * aw + 1 + cellW / 2, 1 + cellH / 2)
    })
    // Keep the glyphs as plain alpha masks so cells can be blitted in JS (far fewer canvas calls).
    const all = a.getImageData(0, 0, this.atlas.width, ah).data
    const stride = this.atlas.width
    this.masks = o.ramp.map((ch, i) => {
      const m = new Uint8Array(aw * ah)
      if (ch !== ' ') {
        for (let j = 0; j < ah; j++) for (let k = 0; k < aw; k++) m[j * aw + k] = all[(j * stride + i * aw + k) * 4 + 3]!
      }
      return m
    })
    this.atlasCache.set(key, { aw, ah, masks: this.masks })
    if (this.atlasCache.size > ATLAS_CACHE_MAX) this.atlasCache.delete(this.atlasCache.keys().next().value!)
  }

  private rampIsRowSafe(o: RenderOptions, size: number, cellW: number): boolean {
    const m = getMeasureCtx()
    m.font = fontString(size, o.bold, o.fontFamily)
    for (const ch of o.ramp) {
      if (ch === ' ') continue
      if (Math.abs(m.measureText(ch).width - cellW) > cellW * 0.03) return false
    }
    return true
  }

  render(frame: AsciiFrame, o: RenderOptions, scale: number): Layout {
    const layout = this.computeLayout(frame, o, scale)
    this.layout = layout
    const { width: W, height: H, cellW, cellH } = layout
    const size = layout.fontPx ?? o.fontSize * scale
    const { canvas, ctx, layer, lctx } = this

    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W
      canvas.height = H
    }
    if (layer.width !== W || layer.height !== H) {
      layer.width = W
      layer.height = H
    }

    // ---- text layer (coloured glyphs on transparent)
    lctx.globalCompositeOperation = 'source-over'
    lctx.clearRect(0, 0, W, H)
    const cols = frame.cols
    const rows = frame.rows

    // Row strings are only used for the plain ramp: edge glyphs go through the glyph atlas, like the software renderer.
    // A fitted grid (stretched cells) also uses the atlas: row strings advance by the font's own glyph width.
    if (o.colorMode === 'mono' && o.edgeFrom === undefined && !o.text && layout.fontPx === undefined && !colorFxActive(o) && this.rampIsRowSafe(o, size, cellW)) {
      lctx.font = fontString(size, o.bold, o.fontFamily)
      lctx.fillStyle = o.monoColor
      lctx.textBaseline = 'middle'
      lctx.textAlign = 'left'
      for (let y = 0; y < rows; y++) {
        let any = false
        let line = ''
        for (let x = 0; x < cols; x++) {
          const g = frame.glyph[y * cols + x]!
          const ch = g === EMPTY_GLYPH ? ' ' : (o.ramp[g] ?? ' ')
          if (ch !== ' ') any = true
          line += ch
        }
        if (any) lctx.fillText(line, 0, y * cellH + cellH / 2)
      }
    } else {
      this.buildAtlas(o, size, cellW, cellH)
      this.fillCellColors(frame, o)
      this.blit(frame, W, H, cellW, cellH)
    }

    // ---- compose
    ctx.globalCompositeOperation = 'source-over'
    ctx.globalAlpha = 1
    ctx.filter = 'none'
    if (o.transparentBg) {
      ctx.clearRect(0, 0, W, H)
    } else {
      ctx.fillStyle = o.bgColor
      ctx.fillRect(0, 0, W, H)
    }
    if (o.glow > 0) this.drawGlow(o, W, H, cellH, !o.transparentBg && luminanceOf(o.bgColor) > 0.5)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    ctx.drawImage(layer, 0, 0)
    // Zoom / shake / RGB split: only when one is on, through getImageData / putImageData.
    const px = resolveFx(o.fx, cellW, cellH)
    if (px) {
      const img = ctx.getImageData(0, 0, W, H)
      applyPixelFx(img.data, W, H, px, hexToRgb(o.bgColor), o.transparentBg)
      ctx.putImageData(img, 0, 0)
    }
    if (o.overlays) drawTexts(ctx, W, H, o.overlays)
    if (o.code) drawCodePanel(ctx, W, H, o.code.frame, o.fontFamily, countLetters(frame))
    if (o.finish) applyFinish(ctx, W, H, o.finish, o.transparentBg)
    return layout
  }

  private drawGlow(o: RenderOptions, W: number, H: number, cellH: number, lightBg: boolean) {
    const g = o.glow / 100
    const [sw, sa] = spreadFactors(o)
    const ctx = this.ctx
    const passes: [HTMLCanvasElement, number, number, number][] = [
      [this.glow1, 4, cellH * (0.25 + 0.35 * g) * sw, Math.min(1, (0.3 + 0.8 * g) * sa)],
      [this.glow2, 10, cellH * (0.9 + 1.4 * g) * sw, Math.min(1, (0.15 + 0.7 * g) * sa)],
    ]
    ctx.globalCompositeOperation = lightBg ? 'source-over' : 'lighter'
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    for (const [canvas, div, blur, alpha] of passes) {
      const gw = Math.max(1, Math.ceil(W / div))
      const gh = Math.max(1, Math.ceil(H / div))
      const gctx = canvas.getContext('2d')!
      // Assigning a size reallocates the backing store even when it is unchanged; only do it on a change.
      if (canvas.width !== gw || canvas.height !== gh) {
        canvas.width = gw
        canvas.height = gh
      } else {
        gctx.clearRect(0, 0, gw, gh)
      }
      gctx.imageSmoothingEnabled = true
      gctx.imageSmoothingQuality = 'high'
      gctx.filter = `blur(${(blur / div).toFixed(2)}px)`
      gctx.drawImage(this.layer, 0, 0, gw, gh)
      gctx.filter = 'none'
      ctx.globalAlpha = alpha
      ctx.drawImage(canvas, 0, 0, W, H)
    }
  }

  /** Draws every glyph mask into the layer's pixel buffer with the cell colour. */
  private blit(frame: AsciiFrame, W: number, H: number, cellW: number, cellH: number) {
    this.blitPixels(frame, W, H, cellW, cellH)
    this.lctx.putImageData(this.layerImg!, 0, 0)
  }

  private blitPixels(frame: AsciiFrame, W: number, H: number, cellW: number, cellH: number) {
    if (!this.layerImg || this.layerImg.width !== W || this.layerImg.height !== H) this.layerImg = new ImageData(W, H)
    const u32 = new Uint32Array(this.layerImg.data.buffer)
    u32.fill(0)
    const aw = this.atlasCellW
    const ah = this.atlasCellH
    const { cols, rows } = frame
    const rgb = this.cellRgb
    for (let y = 0; y < rows; y++) {
      const dy0 = Math.round(y * cellH) - 1
      for (let x = 0; x < cols; x++) {
        const c = y * cols + x
        const gi = frame.glyph[c]!
        if (gi === EMPTY_GLYPH) continue
        const mask = this.masks[gi]
        if (!mask) continue
        const color = rgb[c * 3]! | (rgb[c * 3 + 1]! << 8) | (rgb[c * 3 + 2]! << 16)
        const dx0 = Math.round(x * cellW) - 1
        for (let j = 0; j < ah; j++) {
          const py = dy0 + j
          if (py < 0 || py >= H) continue
          const row = py * W
          for (let k = 0; k < aw; k++) {
            const m = mask[j * aw + k]!
            if (m === 0) continue
            const px = dx0 + k
            if (px < 0 || px >= W) continue
            if (m > u32[row + px]! >>> 24) u32[row + px] = ((m << 24) | color) >>> 0
          }
        }
      }
    }
  }

  // ------------------------------------------------------------ software path
  // The same picture computed on plain arrays, with no canvas drawing per frame. Canvas calls from
  // several workers queue up behind each other; this does not, so video export scales with cores.

  private outBuf = new Uint8ClampedArray(0)
  private softGeom = ''
  private softAll: SoftGlow[] = []
  private softPasses: SoftGlow[] = []
  private softRows = new Int32Array(0)

  /** Renders the frame into an RGBA buffer (alpha always opaque). The buffer is reused on the next call. */
  renderPixels(frame: AsciiFrame, o: RenderOptions, scale: number): { data: Uint8ClampedArray; width: number; height: number } {
    const res = this.drawPixels(frame, o, scale)
    // Zoom / shake / RGB split on the finished picture (the same pass the canvas renderer runs); nothing when all are 0.
    const px = resolveFx(o.fx, this.layout.cellW, this.layout.cellH)
    if (px) applyPixelFx(res.data, res.width, res.height, px, hexToRgb(o.bgColor), false)
    if (o.overlays) this.textToPixels(res.data, res.width, res.height, o.overlays)
    if (o.code) this.codeToPixels(res.data, res.width, res.height, o.code.frame, o.fontFamily, countLetters(frame))
    if (o.finish) applyFinishToPixels(res.data, res.width, res.height, o.finish)
    return res
  }

  /** Draws the overlay texts on a scratch canvas and blends only the part they touched into the pixels (works in a worker). */
  private textToPixels(data: Uint8ClampedArray, W: number, H: number, texts: TextOverlay[]) {
    const c = (this.textCanvas ??= makeCanvas())
    if (c.width !== W || c.height !== H) {
      c.width = W
      c.height = H
    }
    const cx = c.getContext('2d', { willReadFrequently: true })!
    cx.clearRect(0, 0, W, H)
    const b = drawTexts(cx, W, H, texts)
    if (b) blendWatermark(data, W, H, { x: b.x, y: b.y, width: b.w, height: b.h, data: cx.getImageData(b.x, b.y, b.w, b.h).data })
  }

  /** Same as textToPixels for the code panel. */
  private codeToPixels(data: Uint8ClampedArray, W: number, H: number, f: CodeFrame, family: string, letters: number) {
    const c = (this.textCanvas ??= makeCanvas())
    if (c.width !== W || c.height !== H) {
      c.width = W
      c.height = H
    }
    const cx = c.getContext('2d', { willReadFrequently: true })!
    cx.clearRect(0, 0, W, H)
    const b = drawCodePanel(cx, W, H, f, family, letters)
    blendWatermark(data, W, H, { x: b.x, y: b.y, width: b.w, height: b.h, data: cx.getImageData(b.x, b.y, b.w, b.h).data })
  }

  private drawPixels(frame: AsciiFrame, o: RenderOptions, scale: number): { data: Uint8ClampedArray; width: number; height: number } {
    const layout = this.computeLayout(frame, o, scale)
    this.layout = layout
    const { width: W, height: H, cellW, cellH } = layout
    this.buildAtlas(o, layout.fontPx ?? o.fontSize * scale, cellW, cellH)
    this.fillCellColors(frame, o)
    this.blitPixels(frame, W, H, cellW, cellH)
    const layer = new Uint32Array(this.layerImg!.data.buffer)
    if (this.outBuf.length !== W * H * 4) this.outBuf = new Uint8ClampedArray(W * H * 4)
    const out = this.outBuf
    const out32 = new Uint32Array(out.buffer)
    const [bgR, bgG, bgB] = hexToRgb(o.bgColor)
    const bgWord = (0xff000000 | (bgB << 16) | (bgG << 8) | bgR) >>> 0
    const lightBg = luminanceOf(o.bgColor) > 0.5

    // Bloom: the text layer shrunk, blurred and added back, twice (tight and wide), like drawGlow().
    const g = o.glow / 100
    // The grids and lookup tables depend only on the size; radius and strength are set every frame (glow, spread).
    if (o.glow > 0) {
      const geom = `${W}|${H}`
      if (geom !== this.softGeom || this.softAll.length === 0) {
        this.softGeom = geom
        this.softAll = [softGlowPass(W, H, SOFT_DIV_TIGHT), softGlowPass(W, H, SOFT_DIV_WIDE)]
      }
      const [sw, sa] = spreadFactors(o)
      setSoftParams(this.softAll[0]!, cellH * (0.25 + 0.35 * g) * sw, Math.min(1, (0.3 + 0.8 * g) * sa))
      setSoftParams(this.softAll[1]!, cellH * (0.9 + 1.4 * g) * sw, Math.min(1, (0.15 + 0.7 * g) * sa))
      this.softPasses = this.softAll
    } else {
      this.softPasses = []
    }
    const passes = this.softPasses
    for (const p of passes) p.grid.fill(0)
    const pa = passes[0]
    const pb = passes[1]
    if (pa && pb) {
      // One scan of the text layer feeds both shrunk grids. Everything in the loop is a local.
      const ga = pa.grid
      const gb = pb.grid
      const ca = pa.cell
      const cb = pb.cell
      for (let y = 0; y < H; y++) {
        const row = y * W
        const ra = ((y / pa.div) | 0) * pa.gw * 4
        const rb = ((y / pb.div) | 0) * pb.gw * 4
        for (let x = 0; x < W; x++) {
          const v = layer[row + x]!
          if (v === 0) continue
          const a = v >>> 24
          const r = (v & 255) * a
          const gg = ((v >>> 8) & 255) * a
          const b = ((v >>> 16) & 255) * a
          let q = ra + ca[x]!
          ga[q] = ga[q]! + r
          ga[q + 1] = ga[q + 1]! + gg
          ga[q + 2] = ga[q + 2]! + b
          ga[q + 3] = ga[q + 3]! + a
          q = rb + cb[x]!
          gb[q] = gb[q]! + r
          gb[q + 1] = gb[q + 1]! + gg
          gb[q + 2] = gb[q + 2]! + b
          gb[q + 3] = gb[q + 3]! + a
        }
      }
      for (const p of passes) {
        // Sums are alpha-weighted colour (x255) and alpha; scale to 0..255 colour and 0..1 alpha.
        const k = p.alpha / (p.div * p.div * 255)
        const grid = p.grid
        for (let i = 0; i < grid.length; i++) grid[i] = grid[i]! * k
        softBlur(p)
      }
    }

    if (pa && pb) {
      // Both blurred grids are merged into the finer one first (r, g, b, and how much of the
      // background stays visible), so each output pixel needs a single lookup.
      softMerge(pa, pb, lightBg)
      const grid = pa.grid
      const gw = pa.gw
      const x0 = pa.x0
      const tx = pa.tx
      // Two grid rows stretched to full width, as 24.8 fixed point; they change every `div` rows.
      if (this.softRows.length !== W * 8) this.softRows = new Int32Array(W * 8)
      let rowA = this.softRows.subarray(0, W * 4)
      let rowB = this.softRows.subarray(W * 4)
      const stretch = (gy: number, dst: Int32Array) => {
        const base = gy * gw * 4
        for (let x = 0, k = 0; x < W; x++, k += 4) {
          const i = base + x0[x]!
          const s = tx[x]!
          dst[k] = (grid[i]! + (grid[i + 4]! - grid[i]!) * s) * 256
          dst[k + 1] = (grid[i + 1]! + (grid[i + 5]! - grid[i + 1]!) * s) * 256
          dst[k + 2] = (grid[i + 2]! + (grid[i + 6]! - grid[i + 2]!) * s) * 256
          dst[k + 3] = (grid[i + 3]! + (grid[i + 7]! - grid[i + 3]!) * s) * 256
        }
      }
      let haveA = -1
      let haveB = -1
      for (let y = 0; y < H; y++) {
        const gy = Math.min(Math.max((y + 0.5) / pa.div - 0.5, 0), pa.gh - 1)
        const y0 = gy | 0
        const y1 = Math.min(pa.gh - 1, y0 + 1)
        if (haveA !== y0) {
          if (haveB === y0) {
            const swap = rowA
            rowA = rowB
            rowB = swap
            haveB = haveA
          } else {
            stretch(y0, rowA)
          }
          haveA = y0
        }
        if (haveB !== y1) {
          stretch(y1, rowB)
          haveB = y1
        }
        const t = ((gy - y0) * 256) | 0
        const u = 256 - t
        const row = y * W
        for (let x = 0, k = 0; x < W; x++, k += 4) {
          let r = (rowA[k]! * u + rowB[k]! * t) >> 16
          let gg = (rowA[k + 1]! * u + rowB[k + 1]! * t) >> 16
          let b = (rowA[k + 2]! * u + rowB[k + 2]! * t) >> 16
          if (lightBg) {
            const keep = (rowA[k + 3]! * u + rowB[k + 3]! * t) >> 8
            r += (bgR * keep) >> 16
            gg += (bgG * keep) >> 16
            b += (bgB * keep) >> 16
          } else {
            r += bgR
            gg += bgG
            b += bgB
          }
          const v = layer[row + x]!
          if (v !== 0) {
            const a = v >>> 24
            const k2 = 255 - a
            r = (((v & 255) * a + r * k2) * 257) >> 16
            gg = ((((v >>> 8) & 255) * a + gg * k2) * 257) >> 16
            b = ((((v >>> 16) & 255) * a + b * k2) * 257) >> 16
          }
          out32[row + x] = (0xff000000 | ((b > 255 ? 255 : b) << 16) | ((gg > 255 ? 255 : gg) << 8) | (r > 255 ? 255 : r)) >>> 0
        }
      }
    } else {
      // No glow: background with the text layer on top.
      for (let i = 0, n = W * H; i < n; i++) {
        const v = layer[i]!
        if (v === 0) {
          out32[i] = bgWord
          continue
        }
        const a = (v >>> 24) / 255
        const k = 1 - a
        const r = ((v & 255) * a + bgR * k) | 0
        const gg = (((v >>> 8) & 255) * a + bgG * k) | 0
        const b = (((v >>> 16) & 255) * a + bgB * k) | 0
        out32[i] = (0xff000000 | (b << 16) | (gg << 8) | r) >>> 0
      }
    }
    return { data: out, width: W, height: H }
  }

  /** Per-cell colour according to the colour mode. */
  private fillCellColors(frame: AsciiFrame, o: RenderOptions) {
    this.cellRgb = cellColors(frame, o, this.cellRgb)
  }
}

/** Shrink factors of the two bloom grids in the software path. */
const SOFT_DIV_TIGHT = 6
const SOFT_DIV_WIDE = 14

interface SoftGlow {
  div: number
  alpha: number
  gw: number
  gh: number
  /** Box blur radius on the shrunk grid. */
  radius: number
  /** r,g,b,a per grid cell. */
  grid: Float32Array
  tmp: Float32Array
  /** Per output column: offset of the left grid cell in `line`, and the blend towards the right one. */
  x0: Int32Array
  tx: Float32Array
  /** Per output column: offset of the grid cell it falls into, within a grid row. */
  cell: Int32Array
}

function softGlowPass(W: number, H: number, div: number): SoftGlow {
  const gw = Math.ceil(W / div)
  const gh = Math.ceil(H / div)
  const x0 = new Int32Array(W)
  const tx = new Float32Array(W)
  const cell = new Int32Array(W)
  for (let x = 0; x < W; x++) {
    cell[x] = ((x / div) | 0) * 4
    const gx = Math.min(Math.max((x + 0.5) / div - 0.5, 0), gw - 1)
    const i = Math.min(gw - 1, gx | 0)
    x0[x] = i * 4
    tx[x] = i + 1 < gw ? gx - i : 0
  }
  return { div, alpha: 0, gw, gh, radius: 0, grid: new Float32Array(gw * gh * 4 + 4), tmp: new Float32Array(gw * gh * 4 + 4), x0, tx, cell }
}

/** Blur spread (px of the full-size picture) and strength of a pass. */
function setSoftParams(p: SoftGlow, blurPx: number, alpha: number) {
  const sigma = blurPx / p.div
  // Three box blurs of this radius come close to a Gaussian of the same spread.
  p.radius = Math.max(0, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2))
  p.alpha = alpha
}

/**
 * Adds the wide grid `b` into the tight grid `a`, cell by cell. Afterwards `a` holds the glow colour
 * to add and, in its fourth channel, the share of the background that stays visible (0..1).
 */
function softMerge(a: SoftGlow, b: SoftGlow, lightBg: boolean) {
  const ga = a.grid
  const gb = b.grid
  for (let y = 0; y < a.gh; y++) {
    const fy = Math.min(Math.max(((y + 0.5) * a.div) / b.div - 0.5, 0), b.gh - 1)
    const y0 = fy | 0
    const y1 = Math.min(b.gh - 1, y0 + 1)
    const ty = fy - y0
    for (let x = 0; x < a.gw; x++) {
      const fx = Math.min(Math.max(((x + 0.5) * a.div) / b.div - 0.5, 0), b.gw - 1)
      const x0 = fx | 0
      const x1 = Math.min(b.gw - 1, x0 + 1)
      const tx = fx - x0
      const p00 = (y0 * b.gw + x0) * 4
      const p01 = (y0 * b.gw + x1) * 4
      const p10 = (y1 * b.gw + x0) * 4
      const p11 = (y1 * b.gw + x1) * 4
      const q = (y * a.gw + x) * 4
      const at = (c: number) => {
        const top = gb[p00 + c]! + (gb[p01 + c]! - gb[p00 + c]!) * tx
        const bottom = gb[p10 + c]! + (gb[p11 + c]! - gb[p10 + c]!) * tx
        return top + (bottom - top) * ty
      }
      if (lightBg) {
        // Painted one after the other with normal blending, as on a light canvas.
        const keepB = 1 - at(3)
        ga[q] = at(0) + ga[q]! * keepB
        ga[q + 1] = at(1) + ga[q + 1]! * keepB
        ga[q + 2] = at(2) + ga[q + 2]! * keepB
        ga[q + 3] = (1 - ga[q + 3]!) * keepB
      } else {
        ga[q] = ga[q]! + at(0)
        ga[q + 1] = ga[q + 1]! + at(1)
        ga[q + 2] = ga[q + 2]! + at(2)
        ga[q + 3] = 1
      }
    }
  }
}

function softBlur(p: SoftGlow) {
  const { gw, gh, radius: r } = p
  if (r < 1) return
  for (let pass = 0; pass < 3; pass++) {
    boxBlur(p.grid, p.tmp, gw, gh, r, 4, gw * 4)
    boxBlur(p.tmp, p.grid, gh, gw, r, gw * 4, 4)
  }
}

/**
 * Running-sum box blur along one axis, edges clamped. `len` cells per line, `lines` lines;
 * `step` is the distance between neighbouring cells of a line and `lineStep` between lines.
 */
function boxBlur(src: Float32Array, dst: Float32Array, len: number, lines: number, r: number, step: number, lineStep: number) {
  const norm = 1 / (2 * r + 1)
  const last = (len - 1) * step
  for (let l = 0; l < lines; l++) {
    for (let c = 0; c < 4; c++) {
      const base = l * lineStep + c
      const first = src[base]!
      const end = src[base + last]!
      let sum = first * (r + 1)
      for (let i = 1; i <= r; i++) sum += i < len ? src[base + i * step]! : end
      for (let i = 0; i < len; i++) {
        dst[base + i * step] = sum * norm
        const add = i + r + 1
        const drop = i - r
        sum += (add < len ? src[base + add * step]! : end) - (drop >= 0 ? src[base + drop * step]! : first)
      }
    }
  }
}

/** What decides the colour of a cell. */
export type CellColorOptions = Pick<RenderOptions, 'ramp' | 'colorMode' | 'monoColor' | 'paletteStops' | 'minBrightness' | 'vivid'> &
  Partial<Pick<RenderOptions, 'edgeFrom' | 'text' | 'invert' | 'hue' | 'flash' | 'invertFlash'>>

let gradKey = ''
let gradLut: Uint8ClampedArray = new Uint8ClampedArray(768)

/**
 * The colour every cell is drawn with (r, g, b per cell), according to the colour mode. Shared by
 * the canvas renderer, the software renderer and the text-based exports, so they always agree.
 * Pass the previous result as `reuse` to avoid allocating on every frame.
 */
export function cellColors(frame: AsciiFrame, o: CellColorOptions, reuse?: Uint8ClampedArray<ArrayBuffer>): Uint8ClampedArray<ArrayBuffer> {
  const cells = frame.cols * frame.rows
  const out = reuse && reuse.length === cells * 3 ? reuse : new Uint8ClampedArray(cells * 3)
  const rampLen = o.edgeFrom ?? o.text?.from ?? o.ramp.length

  if (o.colorMode === 'color') {
    const minV = (o.minBrightness / 100) * 255
    const vivid = Math.min(1, Math.max(0, o.vivid / 100))
    for (let i = 0; i < cells; i++) {
      let r = frame.rgb[i * 3]!
      let g = frame.rgb[i * 3 + 1]!
      let b = frame.rgb[i * 3 + 2]!
      let mx = r > g ? (r > b ? r : b) : g > b ? g : b
      if (vivid > 0 && mx >= 1) {
        // Brighten towards the fully lit version of the same hue; the glyph already shows how dark the cell is.
        const k = (mx + (255 - mx) * vivid) / mx
        r *= k
        g *= k
        b *= k
        mx *= k
      }
      if (mx < minV) {
        if (mx < 1) {
          r = g = b = minV
        } else {
          const k = minV / mx
          r *= k
          g *= k
          b *= k
        }
      }
      const p = i * 3
      out[p] = r
      out[p + 1] = g
      out[p + 2] = b
    }
  } else if (o.colorMode === 'tint') {
    const key = o.paletteStops.join(',')
    if (key !== gradKey) {
      gradKey = key
      gradLut = makeGradientLut(o.paletteStops)
    }
    const lut = gradLut
    const levels = Math.max(1, rampLen - 1)
    const edgeFrom = o.edgeFrom ?? o.text?.from ?? 0xffff
    const lum = frame.lum
    const haveLum = lum.length === cells
    for (let i = 0; i < cells; i++) {
      const g = frame.glyph[i]!
      let t: number
      if (g >= edgeFrom && g !== EMPTY_GLYPH) {
        // Edge glyphs sit outside the brightness ramp; they take the cell's own brightness.
        t = haveLum ? (o.invert ? 255 - lum[i]! : lum[i]!) : 255
      } else {
        t = g === EMPTY_GLYPH ? 0 : Math.round((g / levels) * 255)
      }
      const p = i * 3
      out[p] = lut[t * 3]!
      out[p + 1] = lut[t * 3 + 1]!
      out[p + 2] = lut[t * 3 + 2]!
    }
  } else {
    const [r, g, b] = hexToRgb(o.monoColor)
    for (let i = 0; i < cells; i++) {
      const p = i * 3
      out[p] = r
      out[p + 1] = g
      out[p + 2] = b
    }
  }
  if (colorFxActive(o)) applyColorFx(out, cells, o)
  if (o.text) {
    const [r, g, b] = hexToRgb(o.text.color)
    for (let i = 0; i < cells; i++) {
      if (frame.glyph[i]! >= o.text.from && frame.glyph[i] !== EMPTY_GLYPH) {
        out[i * 3] = r
        out[i * 3 + 1] = g
        out[i * 3 + 2] = b
      }
    }
  }
  return out
}

/** Plain text of a frame, rows separated by newlines, trailing spaces trimmed. */
export function frameToText(frame: AsciiFrame, ramp: string[]): string {
  const lines: string[] = []
  for (let y = 0; y < frame.rows; y++) {
    let line = ''
    for (let x = 0; x < frame.cols; x++) {
      const g = frame.glyph[y * frame.cols + x]!
      line += g === EMPTY_GLYPH ? ' ' : (ramp[g] ?? ' ')
    }
    lines.push(line.replace(/\s+$/, ''))
  }
  return lines.join('\n')
}
