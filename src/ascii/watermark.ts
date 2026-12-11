// Optional "made with" credit in the bottom-right corner of bitmap exports (PNG, copied image, GIF, MP4).
// `layoutWatermark` is pure; `makeWatermark` pre-renders the text once per export into a small RGBA patch that
// `drawWatermark` (canvas) and `blendWatermark` (raw pixels, used inside the render worker) put on every frame.

import { FONTS } from './settings'

export const WATERMARK_TEXT = 'made with xouyi ASCII'
const FAMILY = FONTS.find((f) => f.id === 'mono')!.family

const SIZE_RATIO = 0.022
const MIN_SIZE = 10
const MAX_SIZE = 40
const MAX_WIDTH_RATIO = 0.6
const OPACITY = 0.7

export interface WatermarkLayout {
  fontSize: number
  /** Left edge and baseline-box top of the text, in output pixels. */
  x: number
  y: number
  textWidth: number
  margin: number
}

/** Size and position for an output of `width` x `height`; `measure(fontSize)` returns the text width at that size. */
export function layoutWatermark(width: number, height: number, measure: (fontSize: number) => number): WatermarkLayout {
  let fontSize = Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(Math.min(width, height) * SIZE_RATIO)))
  let textWidth = measure(fontSize)
  const limit = width * MAX_WIDTH_RATIO
  if (textWidth > limit) {
    fontSize = Math.max(4, Math.floor((fontSize * limit) / textWidth))
    textWidth = measure(fontSize)
  }
  const margin = Math.round(fontSize)
  return { fontSize, textWidth, margin, x: Math.round(width - margin - textWidth), y: Math.round(height - margin - fontSize) }
}

/** Light text for dark backgrounds and the other way round (relative luminance of a `#rrggbb` colour). */
export function isLightColor(hex: string): boolean {
  const n = parseInt(hex.slice(1), 16)
  if (!Number.isFinite(n)) return false
  const r = (n >> 16) & 255
  const g = (n >> 8) & 255
  const b = n & 255
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.5
}

export interface WatermarkPatch {
  /** Top-left of the patch in the output. */
  x: number
  y: number
  width: number
  height: number
  /** Straight (non-premultiplied) RGBA of the patch. */
  data: Uint8ClampedArray<ArrayBuffer>
}

/** Canvas copies of patches, made on first draw (a patch itself stays plain data so it can be sent to a worker). */
const canvases = new WeakMap<object, HTMLCanvasElement>()

function scratch(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

/** Renders the watermark for an output of `width` x `height` (main thread only). */
export function makeWatermark(width: number, height: number, bgColor: string, transparent: boolean): WatermarkPatch {
  const probe = scratch(1, 1).getContext('2d')!
  const font = (px: number) => `${px}px ${FAMILY}`
  const lay = layoutWatermark(width, height, (px) => {
    probe.font = font(px)
    return probe.measureText(WATERMARK_TEXT).width
  })
  const pad = Math.ceil(lay.fontSize * 0.5)
  const pw = Math.ceil(lay.textWidth) + pad * 2
  const ph = Math.ceil(lay.fontSize * 1.3) + pad * 2
  const canvas = scratch(pw, ph)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const light = transparent ? true : !isLightColor(bgColor) // light text on a dark background
  ctx.font = font(lay.fontSize)
  ctx.textBaseline = 'alphabetic'
  ctx.globalAlpha = OPACITY
  ctx.lineJoin = 'round'
  // Soft outline in the opposite tone, then the text with a short blurred shadow.
  ctx.lineWidth = Math.max(2, lay.fontSize * 0.18)
  ctx.strokeStyle = light ? 'rgba(0,0,0,0.55)' : 'rgba(255,255,255,0.55)'
  const baseline = pad + Math.round(lay.fontSize * 0.95)
  ctx.strokeText(WATERMARK_TEXT, pad, baseline)
  ctx.shadowColor = light ? 'rgba(0,0,0,0.6)' : 'rgba(255,255,255,0.6)'
  ctx.shadowBlur = lay.fontSize * 0.25
  ctx.fillStyle = light ? '#ffffff' : '#000000'
  ctx.fillText(WATERMARK_TEXT, pad, baseline)
  const data = ctx.getImageData(0, 0, pw, ph).data
  return { x: lay.x - pad, y: lay.y - pad, width: pw, height: ph, data }
}

/** Draws the patch onto a canvas (the pixels of the patch are already at their final opacity). */
export function drawWatermark(ctx: CanvasRenderingContext2D, patch: Pick<WatermarkPatch, 'x' | 'y' | 'width' | 'height' | 'data'>): void {
  let c = canvases.get(patch)
  if (!c) {
    c = scratch(patch.width, patch.height)
    c.getContext('2d')!.putImageData(new ImageData(patch.data, patch.width, patch.height), 0, 0)
    canvases.set(patch, c)
  }
  ctx.save()
  ctx.globalAlpha = 1
  ctx.shadowColor = 'transparent'
  ctx.drawImage(c, patch.x, patch.y)
  ctx.restore()
}

/** Blends the patch into straight RGBA pixels of `width` x `height` (source-over). Safe in workers. */
export function blendWatermark(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  patch: Pick<WatermarkPatch, 'x' | 'y' | 'width' | 'height' | 'data'>,
): void {
  const d = patch.data
  for (let py = 0; py < patch.height; py++) {
    const y = patch.y + py
    if (y < 0 || y >= height) continue
    for (let px = 0; px < patch.width; px++) {
      const x = patch.x + px
      if (x < 0 || x >= width) continue
      const si = (py * patch.width + px) * 4
      const a = d[si + 3]! / 255
      if (a === 0) continue
      const di = (y * width + x) * 4
      const da = pixels[di + 3]! / 255
      const oa = a + da * (1 - a)
      if (oa === 0) continue
      for (let c = 0; c < 3; c++) pixels[di + c] = (d[si + c]! * a + pixels[di + c]! * da * (1 - a)) / oa
      pixels[di + 3] = oa * 255
    }
  }
}
