// The portal picture: the camera as it is everywhere outside the window, the ASCII art inside it.
// One function serves the on-screen layer (no `ascii`: the art shows through underneath), the
// photo and the recording.

import type { Quad } from './portal'
import type { FrameSource } from './source'
import type { Mask } from './segmenter'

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

export type MaskMode = 'person' | 'background'

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** How opaque the camera picture is where the person probability is `p`: soft around 0.5; "person" shows the room, "background" the person. */
export function cameraAlpha(p: number, mode: MaskMode): number {
  const s = smoothstep(0.25, 0.75, p)
  return Math.round(255 * (mode === 'person' ? 1 - s : s))
}

/** Writes the camera's alpha into the 4th byte of each RGBA pixel of `out`, mirrored (column 0 lands in the last column) like the mirrored camera picture. */
export function fillAlpha(out: Uint8ClampedArray, data: Float32Array, w: number, h: number, mode: MaskMode) {
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[(y * w + w - 1 - x) * 4 + 3] = cameraAlpha(data[y * w + x]!, mode)
}

/** Blends a new mask into the previous one in place, so the edge does not flicker; `tau` seconds, whatever the frame rate. */
export function blendMask(next: Float32Array, prev: Float32Array, dt: number, tau: number) {
  const k = Math.exp(-dt / tau)
  for (let i = 0; i < next.length; i++) next[i] = next[i]! + (prev[i]! - next[i]!) * k
}

/** The crop (pixels of the mirrored camera frame) as a rectangle of the mask's pixels. */
export function maskSourceRect(crop: { x: number; y: number; w: number; h: number }, bw: number, bh: number, mw: number, mh: number) {
  return { x: (crop.x / bw) * mw, y: (crop.y / bh) * mh, w: (crop.w / bw) * mw, h: (crop.h / bh) * mh }
}

let alphaCanvas: HTMLCanvasElement | undefined
let alphaFor: { mask: Mask; mode: MaskMode } | null = null
const scratch = new Map<string, HTMLCanvasElement>()

/**
 * The mask picture: the camera where the mask says "show the camera", nothing elsewhere. `crop` is the
 * shown part of the camera frame (`bw` x `bh` pixels). `ascii` is drawn first, as the base.
 */
export function drawMasked(ctx: CanvasRenderingContext2D, dw: number, dh: number, source: Pick<FrameSource, 'draw'>, mask: Mask, mode: MaskMode, crop: { x: number; y: number; w: number; h: number }, bw: number, bh: number, ascii?: CanvasImageSource) {
  if (ascii) ctx.drawImage(ascii, 0, 0, dw, dh)
  alphaCanvas ??= document.createElement('canvas')
  if (!alphaFor || alphaFor.mask !== mask || alphaFor.mode !== mode) {
    alphaCanvas.width = mask.width
    alphaCanvas.height = mask.height
    const actx = alphaCanvas.getContext('2d')!
    const img = actx.createImageData(mask.width, mask.height)
    fillAlpha(img.data, mask.data, mask.width, mask.height, mode)
    actx.putImageData(img, 0, 0)
    alphaFor = { mask, mode }
  }
  const key = `${dw}x${dh}`
  let tmp = scratch.get(key)
  if (!tmp) {
    if (scratch.size > 3) scratch.clear()
    tmp = document.createElement('canvas')
    tmp.width = dw
    tmp.height = dh
    scratch.set(key, tmp)
  }
  const t = tmp.getContext('2d')!
  t.globalCompositeOperation = 'source-over'
  t.clearRect(0, 0, dw, dh)
  source.draw(t, dw, dh)
  t.globalCompositeOperation = 'destination-in'
  t.imageSmoothingEnabled = true
  const r = maskSourceRect(crop, bw, bh, mask.width, mask.height)
  t.drawImage(alphaCanvas, r.x, r.y, r.w, r.h, 0, 0, dw, dh)
  ctx.drawImage(tmp, 0, 0)
}
