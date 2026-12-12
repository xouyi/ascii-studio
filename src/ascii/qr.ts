// QR code generator. Lazy-loaded (it pulls in the encoder): text, and optionally a picture, become a PNG that the normal
// pipeline turns into characters, so Look settings, colours, Finish overlays and every export work on it.
//
// The PNG is not a normal QR image: it is the character grid itself. One cell of the grid (one character) is a block of
// P x Q identical pixels with one ink level, and the picture is cols*P x rows*Q big, so reading it at cols x rows (the
// converter does, without smoothing: GRID_PICTURE in source.ts) hands every cell its level back. A module is `a` x `b`
// cells and cells are not square (`ca` = cell width / cell height), so `a * ca / b` is close to 1 and modules come out square.
//
// Three layouts, picked by the size of the code:
//  - plain:    no picture. Error correction M.
//  - halftone: picture and a code of up to 84 bytes of text (version 8, 49 modules; a wider one does not fit 300 columns).
//              Every module is 3 x 3 sub-cells; the centre one carries the real module value at full contrast, the 8 around it
//              carry the picture (dithered, ink range limited). Finder, separator, timing, alignment, format and version
//              modules stay solid. Error correction H.
//  - window:   picture and a longer text (up to 151 bytes). The picture replaces a centre window of 13% of the modules (error
//              correction H takes it) and has cell resolution there.
// Dark modules are drawn with the darkest glyph, light ones are blank; the starting look is dark ink on light paper.

import qrcode from 'qrcode-generator'
import { rampForSettings } from './charset'
import { measureCharAspect } from './render'
import { COLS_MAX, DEFAULT_SETTINGS, getFont, type CharsetId, type Settings } from './settings'

export type QrStyle = 'blocks' | 'ascii'
export type QrMode = 'plain' | 'halftone' | 'window'

/** What the dialog was filled in with (kept by the app, so editing a code starts from it). */
export interface QrParams {
  text: string
  style: QrStyle
  picture: { blob: Blob; name: string } | null
}

export interface QrInput {
  text: string
  style: QrStyle
  /** A still picture to work into the code. */
  picture?: Blob | null
  /** Font of the look the code is made for (its glyph shape decides the module geometry). */
  fontId: string
}

export interface QrMade {
  file: File
  /** The starting look: dark ink on light paper, Look values that keep the code readable. */
  look: Settings
  mode: QrMode
  /** Modules on one side, without the quiet zone. */
  modules: number
}

/** Bytes of UTF-8 text that fit a code of version 1..12 (byte mode), by error correction level. */
const CAPACITY = {
  M: [14, 26, 42, 62, 84, 106, 122, 152, 180, 213, 251, 287],
  H: [7, 14, 24, 34, 44, 58, 64, 84, 98, 119, 137, 151],
}
const QUIET = 4
const MAX_VERSION = 12
/** Alignment pattern centres by version (1..12). */
const ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58]]

export function qrBytes(text: string): number {
  return new TextEncoder().encode(text).length
}

/** How many bytes of text fit (with a picture the code needs the stronger error correction). */
export function qrMaxBytes(withPicture: boolean): number {
  return CAPACITY[withPicture ? 'H' : 'M'][MAX_VERSION - 1]!
}

/**
 * Per style: the ink range the picture may use around the centre of a module (halftone; the centre dot has the full range,
 * so it stays readable against the picture) and the glyphs. Chosen by decoding: wider ranges lose scans, narrower ones the picture.
 * ASCII uses the heaviest bold glyph for dark and few shades, so a module still reads as dark when the glyphs are blurred.
 */
const TUNE: Record<QrStyle, { lo: number; hi: number; bold: boolean; charset: CharsetId; chars: string }> = {
  blocks: { lo: 0.08, hi: 0.8, bold: false, charset: 'blocks', chars: '' },
  ascii: { lo: 0.1, hi: 0.8, bold: true, charset: 'custom', chars: ' .oQ' },
}
/** Share of the code's width that the picture window takes (window layout); more than that stops decoding reliably. */
const WINDOW = 0.36
/** The window's darkest ink. */
const WINDOW_INK = 0.9

const randomId = () => String(Math.floor(Math.random() * 1e6)).padStart(6, '0')

/** Cell shape of a module (cols x rows) that is closest to square on screen and fits COLS_MAX. */
function pickShape(total: number, ca: number, halftone: boolean): { a: number; b: number } | null {
  let best: { a: number; b: number } | null = null
  let bestScore = Infinity
  for (let b = 1; b <= 9; b++) {
    for (let a = 2; a <= 15; a++) {
      if (halftone && (a < 5 || b < 3)) continue
      if (total * a > COLS_MAX) continue
      const score = Math.abs((a * ca) / b - 1) - 0.02 * a
      if (score < bestScore) {
        bestScore = score
        best = { a, b }
      }
    }
  }
  return best
}

/** Pixels per cell (P wide, Q tall) so that Q/P is 1/ca closely enough for the converter to land on the same row count. */
function pickPixels(rows: number, ca: number): { P: number; Q: number } {
  for (let P = 1; P <= 12; P++) {
    const Q = Math.max(1, Math.round(P / ca))
    if (Math.abs((Q / P) * ca - 1) * rows < 0.4) return { P, Q }
  }
  return { P: 8, Q: Math.round(8 / ca) }
}

function isFunction(n: number, r: number, c: number, version: number): boolean {
  if ((r < 8 && c < 8) || (r < 8 && c >= n - 8) || (r >= n - 8 && c < 8)) return true // finders and separators
  if ((r === 8 && (c < 9 || c >= n - 8)) || (c === 8 && (r < 9 || r >= n - 8))) return true // format information
  if (r === 6 || c === 6) return true // timing
  if (version >= 7 && ((r < 6 && c >= n - 11 && c < n - 8) || (c < 6 && r >= n - 11 && r < n - 8))) return true
  const pos = ALIGN[version - 1]!
  const last = pos.length - 1
  for (let i = 0; i <= last; i++) {
    for (let j = 0; j <= last; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue
      if (Math.abs(r - pos[i]!) <= 2 && Math.abs(c - pos[j]!) <= 2) return true
    }
  }
  return false
}

/** The picture as ink (0 = paper, 1 = darkest) on a w x h grid, cropped to fill it and stretched to full tonal range. */
async function pictureInk(blob: Blob, w: number, h: number): Promise<Float32Array> {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' })
  try {
    const cv = document.createElement('canvas')
    cv.width = w
    cv.height = h
    const ctx = cv.getContext('2d', { willReadFrequently: true })!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, w, h)
    const s = Math.min(bmp.width / w, bmp.height / h)
    const sw = w * s
    const sh = h * s
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bmp, (bmp.width - sw) / 2, (bmp.height - sh) / 2, sw, sh, 0, 0, w, h)
    const d = ctx.getImageData(0, 0, w, h).data
    const ink = new Float32Array(w * h)
    const hist = new Uint32Array(256)
    for (let i = 0; i < ink.length; i++) {
      const l = Math.round(0.299 * d[i * 4]! + 0.587 * d[i * 4 + 1]! + 0.114 * d[i * 4 + 2]!)
      hist[l]!++
      ink[i] = 1 - l / 255
    }
    // Percentile stretch: the picture's own darkest and lightest 3% become the ends of the range.
    const cut = ink.length * 0.03
    let lo = 0
    let hi = 255
    for (let acc = 0; lo < 255; lo++) if ((acc += hist[lo]!) > cut) break
    for (let acc = 0; hi > 0; hi--) if ((acc += hist[hi]!) > cut) break
    const span = Math.max(24, hi - lo)
    for (let i = 0; i < ink.length; i++) {
      const l = (1 - ink[i]!) * 255
      ink[i] = 1 - Math.min(1, Math.max(0, (l - lo) / span))
    }
    return ink
  } finally {
    bmp.close()
  }
}

/** Floyd-Steinberg to `levels`+1 ink levels; the ink is first squeezed into [lo, hi]. */
function dither(ink: Float32Array, w: number, h: number, levels: number, lo: number, hi: number): Uint8Array {
  const v = new Float32Array(ink.length)
  for (let i = 0; i < v.length; i++) v[i] = lo + ink[i]! * (hi - lo)
  const out = new Uint8Array(v.length)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const old = v[i]!
      const k = Math.min(levels, Math.max(0, Math.round(old * levels)))
      out[i] = k
      const err = old - k / levels
      if (x + 1 < w) v[i + 1]! += err * (7 / 16)
      if (y + 1 < h) {
        if (x > 0) v[i + w - 1]! += err * (3 / 16)
        v[i + w]! += err * (5 / 16)
        if (x + 1 < w) v[i + w + 1]! += err * (1 / 16)
      }
    }
  }
  return out
}

export async function createQr(input: QrInput): Promise<QrMade> {
  const bytes = qrBytes(input.text)
  if (bytes === 0) throw new Error('Enter some text.')
  const tune = TUNE[input.style]
  const hasPicture = !!input.picture

  const look: Settings = {
    ...DEFAULT_SETTINGS,
    fontId: input.fontId,
    charset: tune.charset,
    bold: tune.bold,
    customChars: tune.chars,
    colorMode: 'mono',
    monoColor: '#14110d',
    bgColor: '#f4f0e6',
    transparentBg: false,
    invert: true,
    glow: 0,
    brightness: 0,
    contrast: 0,
    gamma: 1,
    saturation: 100,
    dither: 'none',
    edgeMode: 'off',
  }
  const levels = rampForSettings(look).length - 1
  const ca = measureCharAspect(getFont(look.fontId).family, look.bold)

  // The code itself.
  qrcode.stringToBytes = (s: string) => Array.from(new TextEncoder().encode(s))
  const qr = qrcode(0, hasPicture ? 'H' : 'M')
  qr.addData(input.text, 'Byte')
  try {
    qr.make()
  } catch {
    throw new Error('The text is too long.')
  }
  const n = qr.getModuleCount()
  const version = (n - 17) / 4
  if (version > MAX_VERSION) throw new Error('The text is too long.')
  const total = n + 2 * QUIET

  let mode: QrMode = 'plain'
  let shape = pickShape(total, ca, false)
  if (hasPicture) {
    const half = pickShape(total, ca, true)
    if (half) {
      mode = 'halftone'
      shape = half
    } else mode = 'window'
  }
  if (!shape) throw new Error('The text is too long.')
  const { a, b } = shape
  const cols = total * a
  const rows = total * b
  const cells = new Uint8Array(cols * rows)
  const put = (x0: number, y0: number, w: number, h: number, k: number) => {
    for (let y = y0; y < y0 + h; y++) cells.fill(k, y * cols + x0, y * cols + x0 + w)
  }
  const modX = (c: number) => (QUIET + c) * a
  const modY = (r: number) => (QUIET + r) * b

  if (mode === 'halftone') {
    // The module is split into 3 x 3 sub-cells: the centre one is about a third of it each way, the sides share the rest.
    const cw = Math.max(1, Math.round(a / 3))
    const ch = Math.max(1, Math.round(b / 3))
    const xs = [0, Math.floor((a - cw) / 2), Math.floor((a - cw) / 2) + cw]
    const ws = [xs[1]!, cw, a - xs[2]!]
    const ys = [0, Math.floor((b - ch) / 2), Math.floor((b - ch) / 2) + ch]
    const hs = [ys[1]!, ch, b - ys[2]!]
    const S = 3 * n
    const sub = dither(await pictureInk(input.picture!, S, S), S, S, levels, tune.lo, tune.hi)
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const dark = qr.isDark(r, c)
        if (isFunction(n, r, c, version)) {
          put(modX(c), modY(r), a, b, dark ? levels : 0)
          continue
        }
        for (let sy = 0; sy < 3; sy++) {
          for (let sx = 0; sx < 3; sx++) {
            const k = sx === 1 && sy === 1 ? (dark ? levels : 0) : sub[(r * 3 + sy) * S + c * 3 + sx]!
            put(modX(c) + xs[sx]!, modY(r) + ys[sy]!, ws[sx]!, hs[sy]!, k)
          }
        }
      }
    }
  } else {
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) put(modX(c), modY(r), a, b, levels)
    if (mode === 'window') {
      let wm = Math.round(n * WINDOW)
      if ((n - wm) % 2) wm++
      const wc = wm * a
      const wr = wm * b
      const x0 = modX((n - wm) / 2)
      const y0 = modY((n - wm) / 2)
      const win = dither(await pictureInk(input.picture!, wc, wr), wc, wr, levels, 0, WINDOW_INK)
      for (let y = 0; y < wr; y++) for (let x = 0; x < wc; x++) cells[(y0 + y) * cols + x0 + x] = win[y * wc + x]!
    }
  }

  // Pixels: ink level k is grey 255 * (1 - k / levels), so the look's "invert" turns it back into level k.
  let { P, Q } = pickPixels(rows, ca)
  const grow = Math.max(1, Math.min(4, Math.floor(1000 / (cols * P))))
  P *= grow
  Q *= grow
  const W = cols * P
  const H = rows * Q
  const cv = document.createElement('canvas')
  cv.width = W
  cv.height = H
  const ctx = cv.getContext('2d')!
  const img = ctx.createImageData(W, H)
  const px = new Uint32Array(img.data.buffer)
  const grey = Array.from({ length: levels + 1 }, (_, k) => {
    const g = Math.round(255 * (1 - k / levels))
    return (255 << 24) | (g << 16) | (g << 8) | g
  })
  for (let y = 0; y < rows; y++) {
    for (let q = 0; q < Q; q++) {
      const row = (y * Q + q) * W
      for (let x = 0; x < cols; x++) px.fill(grey[cells[y * cols + x]!]!, row + x * P, row + x * P + P)
    }
  }
  ctx.putImageData(img, 0, 0)
  const blob = await new Promise<Blob | null>((res) => cv.toBlob(res, 'image/png'))
  cv.width = cv.height = 0
  if (!blob) throw new Error('The code could not be drawn.')
  look.cols = cols
  return { file: new File([blob], `qr-${randomId()}.png`, { type: 'image/png' }), look, mode, modules: n }
}
