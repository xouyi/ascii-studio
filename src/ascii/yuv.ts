// RGBA -> planar YUV 4:2:0 (I420) with explicit BT.709 coefficients and limited range (Y 16-235, Cb/Cr 16-240).
// Pure and framework-free, safe in workers. The browser's own RGB -> YUV conversion is not under our control
// (historically BT.601 coefficients), so frames are converted here and handed to the encoder as I420 together
// with a matching colour space, and the same description is written into the file (see BT709_TAG).

/** Colour description of the converted frames; also what the MP4 `colr` box is made from. */
export const BT709_TAG = { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false } as const

// 16.16 fixed-point coefficients. Y = 16 + 219/255 * (Kr R + Kg G + Kb B); Cb/Cr = 128 + 224/255 * (B - Y') / (2 (1 - Kb)), (R - Y') / (2 (1 - Kr)).
const KR = 0.2126
const KB = 0.0722
const KG = 1 - KR - KB
const SCALE = 65536
const SY = 219 / 255
const SC = 224 / 255
export const Y_R = Math.round(KR * SY * SCALE)
export const Y_G = Math.round(KG * SY * SCALE)
export const Y_B = Math.round(KB * SY * SCALE)
export const CB_R = Math.round((-KR / (2 * (1 - KB))) * SC * SCALE)
export const CB_G = Math.round((-KG / (2 * (1 - KB))) * SC * SCALE)
export const CB_B = Math.round(0.5 * SC * SCALE)
export const CR_R = Math.round(0.5 * SC * SCALE)
export const CR_G = Math.round((-KG / (2 * (1 - KR))) * SC * SCALE)
export const CR_B = Math.round((-KB / (2 * (1 - KR))) * SC * SCALE)

/**
 * How strongly a pixel counts when the chroma of a 2x2 block is averaged, as a power of its luma above black.
 * 0 is a plain box average, 1 weights by brightness: a bright coloured dot next to black keeps its own colour
 * instead of being averaged with black's neutral chroma. Measured on dot-on-black frames.
 */
export const CHROMA_WEIGHT_POWER = 2

const tables = new Map<number, Int32Array>()
function weights(power: number): Int32Array {
  let t = tables.get(power)
  if (!t) {
    t = new Int32Array(256)
    // Luma 16 (black) still gets weight 1, so an all-black block averages to neutral chroma and never divides by zero.
    for (let y = 0; y < 256; y++) t[y] = Math.round(Math.pow(Math.max(1, y - 15), power))
    tables.set(power, t)
  }
  return t
}

/** Bytes of an I420 buffer for a w x h picture (chroma planes are rounded up for odd sizes). */
export function i420Length(w: number, h: number): number {
  return w * h + 2 * ((w + 1) >> 1) * ((h + 1) >> 1)
}

/** One pixel's luma (16.16 rounded) from a packed little-endian RGBA word. */
const lumaOf = (px: number) => (Y_R * (px & 255) + Y_G * ((px >> 8) & 255) + Y_B * ((px >> 16) & 255) + 1081344 /* 16.5 * 65536 */) >> 16

/**
 * Converts `src` (RGBA, w*h*4 bytes, alpha ignored) to I420: the Y plane (w*h), then U, then V (each ceil(w/2) x ceil(h/2),
 * stride = width, no padding). `dst` is reused when large enough, so keep one per worker. Odd sizes repeat the last row/column.
 */
export function rgbaToI420(src: Uint8ClampedArray | Uint8Array, w: number, h: number, dst?: Uint8Array | null, weightPower = CHROMA_WEIGHT_POWER): Uint8Array {
  const cw = (w + 1) >> 1
  const ch = (h + 1) >> 1
  const ySize = w * h
  const cSize = cw * ch
  const out = dst && dst.length >= ySize + 2 * cSize ? dst : new Uint8Array(ySize + 2 * cSize)
  const uOff = ySize
  const vOff = ySize + cSize
  const wt = weights(weightPower)
  // Whole 32-bit words when the buffer allows it (RGBA is r | g << 8 | b << 16 | a << 24 on every platform browsers run on).
  const px32 =
    src.byteOffset % 4 === 0
      ? new Uint32Array(src.buffer, src.byteOffset, ySize)
      : new Uint32Array(src.slice(0, ySize * 4).buffer) // unaligned views are rare: one copy

  for (let by = 0; by < ch; by++) {
    const y0 = by * 2
    const y1 = y0 + 1 < h ? y0 + 1 : y0
    const row0 = y0 * w
    const row1 = y1 * w
    for (let bx = 0; bx < cw; bx++) {
      const x0 = bx * 2
      const x1 = x0 + 1 < w ? x0 + 1 : x0
      const i0 = row0 + x0
      const i1 = row0 + x1
      const i2 = row1 + x0
      const i3 = row1 + x1
      const p0 = px32[i0]!
      const p1 = px32[i1]!
      const p2 = px32[i2]!
      const p3 = px32[i3]!
      const l0 = lumaOf(p0)
      const l1 = lumaOf(p1)
      const l2 = lumaOf(p2)
      const l3 = lumaOf(p3)
      out[i0] = l0
      out[i1] = l1
      out[i2] = l2
      out[i3] = l3
      // Chroma offsets from neutral with 4 fractional bits (+/-112 * 16); weight (<= 220^2) times that, summed over 4, stays inside int32.
      const w0 = wt[l0]!
      const w1 = wt[l1]!
      const w2 = wt[l2]!
      const w3 = wt[l3]!
      const su =
        w0 * ((CB_R * (p0 & 255) + CB_G * ((p0 >> 8) & 255) + CB_B * ((p0 >> 16) & 255)) >> 12) +
        w1 * ((CB_R * (p1 & 255) + CB_G * ((p1 >> 8) & 255) + CB_B * ((p1 >> 16) & 255)) >> 12) +
        w2 * ((CB_R * (p2 & 255) + CB_G * ((p2 >> 8) & 255) + CB_B * ((p2 >> 16) & 255)) >> 12) +
        w3 * ((CB_R * (p3 & 255) + CB_G * ((p3 >> 8) & 255) + CB_B * ((p3 >> 16) & 255)) >> 12)
      const sv =
        w0 * ((CR_R * (p0 & 255) + CR_G * ((p0 >> 8) & 255) + CR_B * ((p0 >> 16) & 255)) >> 12) +
        w1 * ((CR_R * (p1 & 255) + CR_G * ((p1 >> 8) & 255) + CR_B * ((p1 >> 16) & 255)) >> 12) +
        w2 * ((CR_R * (p2 & 255) + CR_G * ((p2 >> 8) & 255) + CR_B * ((p2 >> 16) & 255)) >> 12) +
        w3 * ((CR_R * (p3 & 255) + CR_G * ((p3 >> 8) & 255) + CR_B * ((p3 >> 16) & 255)) >> 12)
      const inv = 1 / (w0 + w1 + w2 + w3)
      let u = 128 + ((su * inv + (su >= 0 ? 8 : -8)) / 16 | 0)
      let v = 128 + ((sv * inv + (sv >= 0 ? 8 : -8)) / 16 | 0)
      u = u < 16 ? 16 : u > 240 ? 240 : u
      v = v < 16 ? 16 : v > 240 ? 240 : v
      const c = by * cw + bx
      out[uOff + c] = u
      out[vOff + c] = v
    }
  }
  return out
}
