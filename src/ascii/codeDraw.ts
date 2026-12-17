// The code panel: an editor-style block over the bottom of the finished picture, plus an optional HUD on the art.
// Draws on any 2D context (canvas or worker); every size derives from the picture's height.

import { tokenize, visibleLines, type CodeFrame } from './codePanel'
import { codeTheme } from './codeThemes'
import type { Bounds, Ctx } from './textDraw'

const thousands = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
const two = (n: number) => String(n).padStart(2, '0')

/** Draws the HUD and the panel; returns the rectangle it touched (the whole picture when the HUD is on). */
export function drawCodePanel(ctx: Ctx, W: number, H: number, f: CodeFrame, family: string, letters: number): Bounds {
  const th = codeTheme(f.theme)
  const px = Math.max(8, Math.round(H * 0.0125))
  const lh = px * 1.7
  const y0 = H * (1 - f.height / 100)
  const left = W * 0.1
  ctx.save()
  ctx.textBaseline = 'middle'
  ctx.font = `${px}px ${family}`
  if (f.hud) {
    const d = new Date()
    ctx.fillStyle = th.hud
    ctx.textAlign = 'left'
    ctx.fillText(`${f.file} · ${two(d.getDate())}.${two(d.getMonth() + 1)}.${d.getFullYear()}`, left, H * 0.035)
    ctx.fillText(`letters ${thousands(letters)}`, left, H * 0.035 + lh)
    ctx.fillStyle = th.hudAccent
    ctx.textAlign = 'right'
    ctx.fillText(`t ${f.time.toFixed(2).padStart(5, '0')}s`, W * 0.92, H * 0.035)
    ctx.textAlign = 'left'
  }
  ctx.fillStyle = th.bg
  ctx.fillRect(0, y0, W, H - y0)
  ctx.fillStyle = th.border
  ctx.fillRect(0, y0, W, 1)
  // Clip so long lines are cut at the panel's edge, not wrapped.
  ctx.beginPath()
  ctx.rect(0, y0, W, H - y0)
  ctx.clip()
  const headY = y0 + lh
  ctx.fillStyle = th.muted
  ctx.fillText(f.file, left, headY)
  ctx.textAlign = 'right'
  ctx.fillText('running · 30 fps', W * 0.92, headY)
  ctx.textAlign = 'left'
  const rows = Math.max(0, Math.floor((H - y0 - lh * 2) / lh) - 1)
  const v = visibleLines(f.lines, f.shown, rows)
  const top = headY + lh
  v.lines.forEach((line, i) => {
    const y = top + i * lh
    const cursor = i === v.cursor
    if (cursor) {
      ctx.fillStyle = th.cursorLine
      ctx.fillRect(0, y - lh / 2, W, lh)
    }
    ctx.fillStyle = th.lineNo
    ctx.textAlign = 'right'
    ctx.fillText(String(v.first + 1 + i), W * 0.14, y)
    ctx.textAlign = 'left'
    let x = W * 0.16
    for (const t of tokenize(line)) {
      ctx.fillStyle = th[t.kind === 'plain' ? 'text' : t.kind]
      ctx.fillText(t.text, x, y)
      x += ctx.measureText(t.text).width
    }
    if (cursor && Math.floor(f.time * 2) % 2 === 0) {
      ctx.fillStyle = th.cursor
      ctx.fillRect(x, y - lh * 0.4, px * 0.6, lh * 0.8)
    }
  })
  ctx.restore()
  return f.hud ? { x: 0, y: 0, w: W, h: H } : { x: 0, y: Math.floor(y0), w: W, h: H - Math.floor(y0) }
}
