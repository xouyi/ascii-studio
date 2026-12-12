// Scan check for a drawn QR code. Lazy-loaded (the decoder is a separate chunk): decodes the canvas with jsQR the way a
// phone camera sees it, not pixel-sharp: once at the canvas's own size with the softness of a camera lens, and once shrunk
// to a small picture.
import jsQR from 'jsqr'

/** Width of the shrunk copy, in px. */
export const SMALL_SIDE = 300

/** Box blur of RGBA data in place (radius in px, rows then columns), the same on all three colour channels. */
function blur(data: Uint8ClampedArray, w: number, h: number, r: number) {
  const n = 2 * r + 1
  const line = new Float32Array(Math.max(w, h))
  const pass = (len: number, count: number, stride: number, step: number) => {
    for (let k = 0; k < count; k++) {
      const base = k * stride
      for (let c = 0; c < 3; c++) {
        let sum = 0
        for (let i = -r; i <= r; i++) sum += data[(base + Math.min(len - 1, Math.max(0, i)) * step) * 4 + c]!
        for (let i = 0; i < len; i++) {
          line[i] = sum / n
          sum += data[(base + Math.min(len - 1, i + r + 1) * step) * 4 + c]! - data[(base + Math.max(0, i - r) * step) * 4 + c]!
        }
        for (let i = 0; i < len; i++) data[(base + i * step) * 4 + c] = line[i]!
      }
    }
  }
  pass(w, h, w, 1)
  pass(h, w, 1, w)
}

/** The decoded text of `canvas`, shrunk so its longer side is `maxSide` px (0: own size), softened by `soft` px of box blur. */
export function decodeCanvas(canvas: HTMLCanvasElement, maxSide: number, soft: number): string | null {
  let w = canvas.width
  let h = canvas.height
  if (w === 0 || h === 0) return null
  let source: HTMLCanvasElement = canvas
  let tmp: HTMLCanvasElement | null = null
  if (maxSide > 0 && Math.max(w, h) > maxSide) {
    const k = maxSide / Math.max(w, h)
    w = Math.max(1, Math.round(w * k))
    h = Math.max(1, Math.round(h * k))
    tmp = document.createElement('canvas')
    tmp.width = w
    tmp.height = h
    const c = tmp.getContext('2d')!
    c.fillStyle = '#fff'
    c.fillRect(0, 0, w, h)
    c.imageSmoothingQuality = 'high'
    c.drawImage(canvas, 0, 0, w, h)
    source = tmp
  }
  const img = source.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h)
  if (tmp) tmp.width = tmp.height = 0
  if (soft > 0) blur(img.data, w, h, soft)
  return jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' })?.data ?? null
}

export interface ScanResult {
  /** Decoded at a size a screen or a print shows it at (several sizes and lens softness are tried, like a scanner app does). */
  full: boolean
  /** Decoded after shrinking to SMALL_SIDE px, the way a small camera picture shows it. */
  small: boolean
}

/**
 * Whether `canvas` decodes to `text`. `soft` is the radius of a box blur, the softness of a camera lens. jsQR reads large
 * modules badly (its threshold window is 8 px), so a big canvas is tried at several smaller sizes, as scanner apps do.
 */
export function scanCanvas(canvas: HTMLCanvasElement, text: string): ScanResult {
  const ok = (side: number, soft: number) => decodeCanvas(canvas, side, soft) === text
  const own = Math.max(canvas.width, canvas.height)
  // A code that only decodes at one lucky size is not one to rely on: most of these views have to read it, and the small
  // picture has to read without any help from blur.
  const views: [number, number][] = [[700, 0], [500, 1], [900, 0], [500, 0], [400, 1], [350, 1], [700, 1], [400, 0], [0, Math.max(1, Math.round(own / 600))]]
  let passed = 0
  for (const [side, soft] of views) if (ok(side, soft)) passed++
  const full = passed >= 5
  const small = ok(SMALL_SIDE, 0)
  return { full, small }
}
