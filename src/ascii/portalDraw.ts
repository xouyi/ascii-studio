// The portal picture: the camera as it is everywhere outside the window, the ASCII art inside it.
// One function serves the on-screen layer (no `ascii`: the art shows through underneath), the
// photo and the recording.

import type { Quad } from './portal'
import type { FrameSource } from './source'

/** `quad` is in normalized coordinates of the picture `source` draws. `ascii` is drawn first, as the base. */
export function drawPortal(ctx: CanvasRenderingContext2D, dw: number, dh: number, source: Pick<FrameSource, 'draw'>, quad: Quad | null, color: string, ascii?: CanvasImageSource) {
  ctx.save()
  if (ascii) ctx.drawImage(ascii, 0, 0, dw, dh)
  const path = new Path2D()
  if (quad) quad.forEach((p, i) => (i ? path.lineTo(p.x * dw, p.y * dh) : path.moveTo(p.x * dw, p.y * dh)))
  path.closePath()
  ctx.save()
  if (quad) {
    const hole = new Path2D()
    hole.rect(0, 0, dw, dh)
    hole.addPath(path)
    ctx.clip(hole, 'evenodd')
  }
  source.draw(ctx, dw, dh)
  ctx.restore()
  if (quad) {
    ctx.strokeStyle = color
    ctx.lineWidth = Math.max(1.5, dw / 500)
    ctx.lineJoin = 'round'
    ctx.shadowColor = color
    ctx.shadowBlur = Math.max(6, dw / 120)
    ctx.stroke(path)
  }
  ctx.restore()
}
