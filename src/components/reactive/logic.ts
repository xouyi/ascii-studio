// Pure helpers for the Audio FX tab (no Vue, no DOM), so they can be tested under Bun.
import { BANDS, MAX_RULES, REACTIVE_TARGETS, type Band, type ReactiveRule, type ReactiveTarget } from '../../ascii/audio/types'

export interface RuleLike {
  band: Band
  target: ReactiveTarget
  amount: number
}
export interface PresetLike {
  id: string
  rules: readonly RuleLike[]
}

const key = (r: RuleLike) => `${r.band}|${r.target}|${Math.round(r.amount)}`

/** Order-insensitive identity of a rule set (ids ignored, amounts rounded). */
export function rulesKey(rules: readonly RuleLike[]): string {
  return rules.map(key).sort().join(',')
}

/** The id of the preset whose rules equal `rules` (order-insensitive, ids ignored), or null. */
export function matchingPreset(rules: readonly RuleLike[], presets: readonly PresetLike[]): string | null {
  if (rules.length === 0) return null
  const mine = rules.map(key).sort().join(',')
  for (const p of presets) {
    if (p.rules.length === rules.length && p.rules.map(key).sort().join(',') === mine) return p.id
  }
  return null
}

/** The rule "Add rule" creates: Bass -> Glow +60 first, then the first band+target pair not already used. Null when full or every pair is taken. */
export function defaultNewRule(existing: readonly Pick<ReactiveRule, 'band' | 'target'>[]): RuleLike | null {
  if (existing.length >= MAX_RULES) return null
  const used = new Set(existing.map((r) => `${r.band}|${r.target}`))
  const order: [Band, ReactiveTarget][] = [['bass', 'glow'], ['beat', 'brightness'], ['level', 'contrast'], ['treble', 'vivid']]
  for (const b of BANDS) for (const t of REACTIVE_TARGETS) order.push([b, t])
  for (const [band, target] of order) if (!used.has(`${band}|${target}`)) return { band, target, amount: 60 }
  return null
}

/** 0..100 integer for a meter, tolerant of NaN and out-of-range values. Rounds down, so a bar reads 100 only when the value really is (about) 1. */
export function meterPercent(v: number): number {
  if (!Number.isFinite(v)) return 0
  const c = Math.min(1, Math.max(0, v))
  return c >= 0.9995 ? 100 : Math.floor(c * 100)
}

/** The highest value of `values` (frames at `rate` per second) in the `seconds` up to and including time `t`; 0 when empty. Pure, so a peak-hold tick needs no state. */
export function windowPeak(values: ArrayLike<number>, rate: number, t: number, seconds = 1.2): number {
  const n = values.length
  if (n === 0 || !(rate > 0)) return 0
  const hi = Math.min(n - 1, Math.max(0, Math.floor(t * rate)))
  const lo = Math.max(0, hi - Math.ceil(seconds * rate))
  let m = 0
  for (let i = lo; i <= hi; i++) if (values[i]! > m) m = values[i]!
  return m
}

/** "+60" / "-25" / "0" */
export function signed(n: number): string {
  const r = Math.round(n)
  return r > 0 ? `+${r}` : String(r)
}

export interface FxLike {
  intensity: number
  sensitivity: number
  smoothing: number
  rules: readonly RuleLike[]
}
export interface SavedFxLike extends FxLike {
  id: string
}

/** The id of the saved preset equal to `fx` (rules order-insensitive, plus intensity, sensitivity and smoothing), or null. */
export function matchingSaved(fx: FxLike, saved: readonly SavedFxLike[]): string | null {
  if (fx.rules.length === 0) return null
  const mine = rulesKey(fx.rules)
  for (const p of saved) {
    if (
      p.rules.length === fx.rules.length && rulesKey(p.rules) === mine &&
      Math.round(p.intensity) === Math.round(fx.intensity) &&
      Math.round(p.sensitivity) === Math.round(fx.sensitivity) &&
      Math.round(p.smoothing) === Math.round(fx.smoothing)
    ) return p.id
  }
  return null
}
