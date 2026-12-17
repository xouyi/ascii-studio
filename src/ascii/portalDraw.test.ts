import { expect, test } from 'bun:test'
import { blendMask, cameraAlpha, fillAlpha, maskSourceRect } from './portalDraw'

test('person mode shows the camera where the person is not, background mode the reverse', () => {
  expect(cameraAlpha(0, 'person')).toBe(255)
  expect(cameraAlpha(1, 'person')).toBe(0)
  expect(cameraAlpha(0, 'background')).toBe(0)
  expect(cameraAlpha(1, 'background')).toBe(255)
})

test('the soft edge is monotonic', () => {
  let prev = -1
  for (let p = 0; p <= 1; p += 0.01) {
    const a = cameraAlpha(p, 'background')
    expect(a).toBeGreaterThanOrEqual(prev)
    prev = a
  }
})

test('the alpha is mirrored: column 0 lands in the last column', () => {
  const out = new Uint8ClampedArray(3 * 4)
  fillAlpha(out, new Float32Array([1, 0.5, 0]), 3, 1, 'background')
  expect([out[3], out[7], out[11]]).toEqual([cameraAlpha(0, 'background'), cameraAlpha(0.5, 'background'), 255])
})

test('the crop maps onto the mask pixels', () => {
  expect(maskSourceRect({ x: 320, y: 0, w: 320, h: 480 }, 640, 480, 256, 256)).toEqual({ x: 128, y: 0, w: 128, h: 256 })
})

test('blending keeps the old mask for a short step and takes the new one for a long step', () => {
  const a = new Float32Array([1])
  blendMask(a, new Float32Array([0]), 1e-6, 0.036)
  expect(a[0]).toBeLessThan(0.01)
  const b = new Float32Array([1])
  blendMask(b, new Float32Array([0]), 10, 0.036)
  expect(b[0]).toBeGreaterThan(0.99)
})
