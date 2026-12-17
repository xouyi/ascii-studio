import { expect, test } from 'bun:test'
import { ANALYSIS_RATE } from './analysis'
import { createLiveShaper, defaultLiveFx, liveEnvelopes, newBand, newBeat, parseLiveFx, stepBand, stepBeat } from './live'
import { modulateLayers } from './reactive'
import { DEFAULT_SETTINGS } from '../settings'

const dt = 1 / ANALYSIS_RATE

test('steady tone reads mid, a sudden rise near 1, silence 0 without NaN', () => {
  const st = newBand()
  let v = 0
  for (let i = 0; i < 600; i++) v = stepBand(st, -20, dt)
  expect(v).toBeGreaterThan(0.2)
  expect(v).toBeLessThan(0.6)
  expect(stepBand(st, -5, dt)).toBeGreaterThan(0.85)
  expect(stepBand(newBand(), -150, dt)).toBe(0)
  const silent = newBand()
  for (let i = 0; i < 100; i++) expect(Number.isFinite(stepBand(silent, -Infinity, dt))).toBe(true)
})

test('beat fires on a spike, not again within the refractory time', () => {
  const st = newBeat()
  let t = 0
  for (let i = 0; i < 120; i++, t += dt) stepBeat(st, 2, t, dt)
  expect(stepBeat(st, 30, t, dt)).toBeGreaterThan(0.6)
  t += dt
  st.pulse = 0 // a second spike 16 ms later must not retrigger
  expect(stepBeat(st, 30, t, dt)).toBe(0)
  for (let i = 0; i < 20; i++, t += dt) stepBeat(st, 2, t, dt)
  expect(stepBeat(st, 30, t + 0.5, dt)).toBeGreaterThan(0.6)
})

test('live values change a target through the existing rules', () => {
  const rules = [{ id: 'r1', band: 'bass' as const, target: 'glow' as const, amount: 80 }]
  const env = (bass: number) => liveEnvelopes({ bass, mid: 0, treble: 0, level: 0, beat: 0 })
  const run = (bass: number) => modulateLayers(DEFAULT_SETTINGS, [{ spec: { intensity: 100, rules }, env: env(bass), weight: 1 }], 0).glow
  expect(run(1)).toBeGreaterThan(run(0))
  const shape = createLiveShaper()
  expect(shape({ bass: 1, mid: 0, treble: 0, level: 0, beat: 0 }, { sensitivity: 50, smoothing: 0 }, dt).bass).toBe(1)
})

const bare = (f: ReturnType<typeof defaultLiveFx>) => ({ ...f, rules: f.rules.map(({ band, target, amount }) => ({ band, target, amount })) })

test('liveFx storage round-trips and rejects junk', () => {
  const fx = defaultLiveFx()
  expect(fx.rules.length).toBeGreaterThan(0)
  expect(parseLiveFx(JSON.stringify(fx))).toEqual(fx)
  expect(bare(parseLiveFx('nope{'))).toEqual(bare(fx))
  expect(bare(parseLiveFx('[1]'))).toEqual(bare(fx))
  expect(bare(parseLiveFx(null))).toEqual(bare(fx))
  const bad = parseLiveFx(JSON.stringify({ intensity: 9999, sensitivity: -5, rules: [{ band: 'x', target: 'glow', amount: 1 }, 7] }))
  expect(bad.intensity).toBeLessThanOrEqual(300)
  expect(bad.sensitivity).toBe(0)
  expect(bad.rules).toEqual([])
})
