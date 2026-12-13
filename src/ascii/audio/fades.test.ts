import { expect, test } from 'bun:test'
import { planVoices } from './player'

test('overlapping fades follow the product curve', () => {
  const spec = {
    original: { from: 0, to: 0, fadeIn: 0, fadeOut: 0, gain: 1, muted: false },
    clips: [{ id: 'c', start: 0, offset: 0, duration: 2, fadeIn: 2, fadeOut: 2 }],
  }
  const [v] = planVoices({ spec: spec as never, originalDuration: 0, clipDurations: new Map([['c', 2]]), duration: 2 }, 0)
  const env = v!.envelope
  const at = (t: number) => {
    const i = env.findIndex((p) => p.at >= t)
    const a = env[i - 1]!
    const b = env[i]!
    return a.v + ((b.v - a.v) * (t - a.at)) / (b.at - a.at)
  }
  for (const t of [0.5, 1, 1.5]) expect(Math.abs(at(t) - (t / 2) * ((2 - t) / 2))).toBeLessThan(0.03)
})
