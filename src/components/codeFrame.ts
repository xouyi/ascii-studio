import { GRID_STEP } from '../ascii/codeGen'
import type { FrameSource } from '../ascii/source'

/** The frame sent to the AI: the ORIGINAL picture at the playhead (never the ASCII art), 512 px on the long side, or 768 px with the percent grid drawn on it. */
export function codeFrame(s: FrameSource, grid: boolean): HTMLCanvasElement {
  const k = Math.min(1, (grid ? 768 : 512) / Math.max(s.width, s.height))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(s.width * k))
  c.height = Math.max(1, Math.round(s.height * k))
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, c.width, c.height)
  s.draw(ctx, c.width, c.height)
  if (grid) drawGrid(ctx, c.width, c.height)
  return c
}

// Each line is drawn twice (dark under, light over, 1 px apart) so it reads on dark and light pictures; each number sits on a small dark rounded background.
function drawGrid(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const px = Math.max(9, Math.round(Math.max(w, h) / 64))
  ctx.font = `${px}px sans-serif`
  ctx.textBaseline = 'middle'
  ctx.lineWidth = 1
  for (let p = GRID_STEP; p < 100; p += GRID_STEP) {
    const x = Math.round((p / 100) * w), y = Math.round((p / 100) * h)
    for (const [col, o] of [['rgba(0,0,0,0.7)', 0], ['rgba(255,255,255,0.8)', 1]] as const) {
      ctx.strokeStyle = col
      ctx.beginPath()
      ctx.moveTo(x + o + 0.5, 0); ctx.lineTo(x + o + 0.5, h)
      ctx.moveTo(0, y + o + 0.5); ctx.lineTo(w, y + o + 0.5)
      ctx.stroke()
    }
  }
  const tag = (text: string, cx: number, cy: number) => {
    const tw = ctx.measureText(text).width + 6, th = px + 4
    ctx.fillStyle = 'rgba(0,0,0,0.75)'
    ctx.beginPath()
    ctx.roundRect(Math.min(w - tw, Math.max(0, cx - tw / 2)), Math.min(h - th, Math.max(0, cy - th / 2)), tw, th, 3)
    ctx.fill()
    ctx.fillStyle = '#fff'
    ctx.textAlign = 'center'
    ctx.fillText(text, Math.min(w - tw / 2, Math.max(tw / 2, cx)), Math.min(h - th / 2, Math.max(th / 2, cy)) + 0.5)
  }
  for (let p = GRID_STEP; p < 100; p += GRID_STEP) {
    tag(String(p), (p / 100) * w, px / 2 + 3)
    tag(String(p), px, (p / 100) * h)
  }
}

/** The frame as JPEG base64 without the data: prefix (quality 0.8 with the grid, 0.7 without). */
export const codeFrameJpeg = (s: FrameSource, grid: boolean): string => codeFrame(s, grid).toDataURL('image/jpeg', grid ? 0.8 : 0.7).split(',')[1] ?? ''
