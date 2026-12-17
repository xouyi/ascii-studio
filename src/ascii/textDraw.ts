// Text lane, overlay mode: real text drawn on the finished ASCII picture. `layoutText` is pure (the measuring function is a
// parameter); `drawTexts` draws on any 2D context (canvas or worker) and everything scales with the picture's height.

import type { TextOverlay } from './textOverlay'
import { textFamily } from './textStyle'

export type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
export type Measure = (text: string, px: number) => number
type LayoutIn = Pick<TextOverlay, 'text' | 'size' | 'upper' | 'align' | 'spacing' | 'lineHeight' | 'boxOn' | 'boxPad'>

export interface TextLayout {
  /** Font size in pixels. */
  px: number
  /** Size of the whole block (the text plus the box padding). */
  w: number
  h: number
  /** Box padding in pixels (0 without a box). */
  pad: number
  /** Per line: left edge and vertical middle relative to the block's centre, and its width. */
  lines: { text: string; x: number; y: number; w: number }[]
}

/** Slide distance in font sizes. */
const SLIDE = 1.5

/** Size and line positions of a text on a picture of `W` x `H` pixels, relative to the centre of the block. */
export function layoutText(o: LayoutIn, _W: number, H: number, measure: Measure): TextLayout {
  const px = Math.max(1, (o.size / 100) * H)
  const ls = (o.spacing / 100) * px
  const raw = (o.upper ? o.text.toUpperCase() : o.text).split('\n')
  const widths = raw.map((l) => {
    const cs = [...l]
    if (cs.length === 0) return 0
    return ls === 0 ? measure(l, px) : cs.reduce((a, c) => a + measure(c, px), 0) + ls * (cs.length - 1)
  })
  const textW = Math.max(0, ...widths)
  const lineH = (o.lineHeight / 100) * px
  const textH = lineH * raw.length
  const pad = o.boxOn ? (o.boxPad / 100) * px : 0
  const lines = raw.map((text, i) => {
    const w = widths[i]!
    const x = o.align === 'left' ? -textW / 2 : o.align === 'right' ? textW / 2 - w : -w / 2
    return { text, x, y: -textH / 2 + (i + 0.5) * lineH, w }
  })
  return { px, w: textW + 2 * pad, h: textH + 2 * pad, pad, lines }
}

export const fontOf = (o: Pick<TextOverlay, 'font' | 'bold' | 'italic'>, px: number) => `${o.italic ? 'italic ' : ''}${o.bold ? 700 : 400} ${px}px ${textFamily(o.font)}`

/** Measures with a 2D context: sets the overlay's font, then the width of `text` at `px`. */
export function measureWith(ctx: Ctx, o: Pick<TextOverlay, 'font' | 'bold' | 'italic'>): Measure {
  return (text, px) => {
    ctx.font = fontOf(o, px)
    return ctx.measureText(text).width
  }
}

export interface Bounds {
  x: number
  y: number
  w: number
  h: number
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  const k = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + k, y)
  ctx.arcTo(x + w, y, x + w, y + h, k)
  ctx.arcTo(x + w, y + h, x, y + h, k)
  ctx.arcTo(x, y + h, x, y, k)
  ctx.arcTo(x, y, x + w, y, k)
  ctx.closePath()
}

/** Pixels that can be touched by the text (rotated block plus outline and shadow), clipped to the picture; null when nothing shows. */
function boundsOf(o: TextOverlay, L: TextLayout, cx: number, cy: number, W: number, H: number): Bounds | null {
  const m = L.px * (o.outlineWidth + o.shadowBlur + o.shadowOffset) / 100 + 4
  const a = (o.rotation * Math.PI) / 180
  const c = Math.abs(Math.cos(a))
  const s = Math.abs(Math.sin(a))
  const hw = c * (L.w / 2 + m) + s * (L.h / 2 + m)
  const hh = s * (L.w / 2 + m) + c * (L.h / 2 + m)
  const x0 = Math.max(0, Math.floor(cx - hw))
  const y0 = Math.max(0, Math.floor(cy - hh))
  const x1 = Math.min(W, Math.ceil(cx + hw))
  const y1 = Math.min(H, Math.ceil(cy + hh))
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null
}

function drawOne(ctx: Ctx, W: number, H: number, o: TextOverlay): Bounds | null {
  const L = layoutText(o, W, H, measureWith(ctx, o))
  const cx = (o.x / 100) * W
  const cy = (o.y / 100) * H + o.rise * SLIDE * L.px
  ctx.save()
  ctx.globalCompositeOperation = 'source-over'
  ctx.filter = 'none'
  ctx.translate(cx, cy)
  ctx.rotate((o.rotation * Math.PI) / 180)
  const boxAlpha = (o.boxOpacity / 100) * o.alpha // a typewriter has alpha 1: its box is there from the start
  if (o.boxOn && boxAlpha > 0) {
    ctx.globalAlpha = boxAlpha
    ctx.fillStyle = o.boxColor
    roundRect(ctx, -L.w / 2, -L.h / 2, L.w, L.h, (o.boxRadius / 100) * (Math.min(L.w, L.h) / 2))
    ctx.fill()
  }
  const a = (o.opacity / 100) * o.alpha
  if (a > 0 && o.shown > 0) {
    ctx.globalAlpha = a
    ctx.font = fontOf(o, L.px)
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.lineJoin = 'round'
    ctx.miterLimit = 2
    ctx.fillStyle = o.color
    ctx.strokeStyle = o.outlineColor
    ctx.lineWidth = (o.outlineWidth / 100) * L.px * 2 // half of it lies under the fill
    // shortcut: one pass with the shadow on stroke and fill, so a translucent outlined text shows a slightly darker shadow rim; upgrade by drawing the group on a scratch canvas.
    if (o.shadowBlur > 0 || o.shadowOffset > 0) {
      ctx.shadowColor = o.shadowColor
      ctx.shadowBlur = (o.shadowBlur / 100) * L.px
      ctx.shadowOffsetX = ctx.shadowOffsetY = (o.shadowOffset / 100) * L.px * 0.7
    }
    const ls = (o.spacing / 100) * L.px
    let seen = 0
    for (const line of L.lines) {
      const cs = [...line.text]
      const k = Math.max(0, Math.min(cs.length, o.shown - seen))
      seen += cs.length + 1
      if (k === 0) continue
      const put = (s: string, x: number) => {
        if (o.outlineWidth > 0) ctx.strokeText(s, x, line.y)
        ctx.fillText(s, x, line.y)
      }
      if (ls === 0) {
        put(cs.slice(0, k).join(''), line.x)
      } else {
        let x = line.x
        for (let i = 0; i < k; i++) {
          put(cs[i]!, x)
          x += ctx.measureText(cs[i]!).width + ls
        }
      }
    }
  }
  ctx.restore()
  return boundsOf(o, L, cx, cy, W, H)
}

/**
 * Draws the overlay-mode texts on a `W` x `H` picture (source-over; the context's own state is left as it was). Returns the
 * pixels they may have touched (null when nothing was drawn): the worker path reads back only that.
 */
export function drawTexts(ctx: Ctx, W: number, H: number, texts: readonly TextOverlay[]): Bounds | null {
  let out: Bounds | null = null
  for (const o of texts) {
    if (o.mode !== 'overlay') continue
    const b = drawOne(ctx, W, H, o)
    if (!b) continue
    if (!out) {
      out = b
    } else {
      const x0 = Math.min(out.x, b.x)
      const y0 = Math.min(out.y, b.y)
      out = { x: x0, y: y0, w: Math.max(out.x + out.w, b.x + b.w) - x0, h: Math.max(out.y + out.h, b.y + b.h) - y0 }
    }
  }
  return out
}
