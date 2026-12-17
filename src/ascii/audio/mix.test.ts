import { expect, test } from 'bun:test'
import { mixdown } from './mix'
import { splitClip } from './clips'
import type { AudioSpec } from './types'

const rate = 1000
const base = { id: 'a', name: 'a', start: 0.0013, offset: 0, duration: 1.0007, gain: 1, fadeIn: 0, fadeOut: 0, muted: false }
const spec = (clips: AudioSpec['clips']) => ({ masterGain: 1, original: { from: null, to: null, fadeIn: 0, fadeOut: 0, gain: 1, muted: false }, clips }) as unknown as AudioSpec
const pcm = { sampleRate: rate, channels: [new Float32Array(3000).fill(1)] }

test('split halves leave no gap or overlap at the seam', () => {
  const whole = mixdown(spec([base]), null, new Map([['a', pcm]]), 1.2, rate).channels[0]!
  const [a, b] = splitClip(base, 0.4017, 'b')!
  const split = mixdown(spec([a, b]), null, new Map([['a', pcm], ['b', pcm]]), 1.2, rate).channels[0]!
  expect(Array.from(split)).toEqual(Array.from(whole))
})

test('splitting inside a fade is refused, at its edge is allowed', () => {
  const c = { ...base, start: 0, duration: 4, fadeIn: 4 }
  expect(splitClip(c, 2, 'b')).toBeNull()
  expect(splitClip({ ...c, fadeIn: 1, fadeOut: 1 }, 2, 'b')).not.toBeNull()
  expect(splitClip({ ...c, fadeIn: 1, fadeOut: 1 }, 3.5, 'b')).toBeNull()
})
