// Turns envelopes into look changes. Pure and deterministic: preview and export call the same functions.
import { COLS_MAX, COLS_MIN, type Settings } from '../settings'
import { envelopeAt, type Envelopes } from './analysis'
import { BANDS, INTENSITY_DEFAULT, MAX_RULES, newId, REACTIVE_TARGETS, type ReactiveRule, type ReactiveSpec, type ReactiveTarget } from './types'

/** Targets that follow the absolute-range formula of `TARGET_RANGES`; every target except `cols`. */
type RangeTarget = Exclude<ReactiveTarget, 'cols'>

/**
 * [min, max] of every target that works on an absolute range: its value moves by amount/100 * intensity/100 * envelope *
 * (max - min) and is clamped to [min, max]. Mirrors the ranges validated in settings.ts. Charset, font and the other
 * layout settings are deliberately absent and can never be modulated.
 *
 * `cols` is the one target that is NOT here: its amount is a percentage change of the BASE column count (+100 doubles it
 * at envelope 1, -50 halves it), so the range formula does not fit. It has its own path (`reactiveCols`): the factor
 * 1 + sum(amount/100 * intensity/100 * envelope * weight) over all `cols` rules is clamped to COLS_FACTOR_MIN..MAX,
 * quantised to steps of COLS_STEP (4 % of base) and the result is clamped to the Columns slider's own range. The
 * result goes to `Settings.fxCols`, never to `cols`, so the output's pixel size stays that of the base look.
 */
export const TARGET_RANGES: Record<RangeTarget, readonly [number, number]> = {
  glow: [0, 100],
  brightness: [-100, 100],
  contrast: [-100, 100],
  saturation: [0, 300],
  vivid: [0, 100],
  minBrightness: [0, 80],
  edgeStrength: [0, 100],
  zoom: [0, 25],
  shake: [0, 100],
  flash: [0, 100],
  invertFlash: [0, 100],
  hue: [0, 360],
  rgbSplit: [0, 100],
  glowSpread: [0, 100],
}

/** Labels for the UI. */
export const TARGET_LABELS: Record<ReactiveTarget, string> = {
  glow: 'Glow', brightness: 'Brightness', contrast: 'Contrast', saturation: 'Saturation', vivid: 'Vivid', minBrightness: 'Min brightness', edgeStrength: 'Edge strength',
  zoom: 'Zoom punch', shake: 'Shake', flash: 'Flash', invertFlash: 'Invert flash', hue: 'Hue shift', rgbSplit: 'RGB split', glowSpread: 'Glow spread',
  cols: 'Columns',
}

/** Smallest and largest factor of the base column count a `cols` rule may reach (before the slider's own range is applied). */
export const COLS_FACTOR_MIN = 0.25
export const COLS_FACTOR_MAX = 2
/** The factor snaps to multiples of this (4 % of base), so envelope wobble does not change the grid on every frame. */
export const COLS_STEP = 0.04

/**
 * Effective column count for a base count and the summed relative change of all `cols` rules (+1 = double, -0.5 = half):
 * factor = clamp(1 + change, 0.25, 2), rounded to a multiple of 4 %, cols = round(base * factor), clamped to the Columns
 * slider's range (40..300). Returns `base` itself for a change near zero (the grid is then exactly the base look).
 */
export function reactiveCols(base: number, change: number): number {
  const f = Math.min(COLS_FACTOR_MAX, Math.max(COLS_FACTOR_MIN, 1 + change))
  const q = Math.round(f / COLS_STEP) * COLS_STEP
  return Math.min(COLS_MAX, Math.max(COLS_MIN, Math.round(base * q)))
}

/** The picker headings of the rule target select: ordinary look settings, then the effects made for sound. */
export const EFFECT_TARGETS: readonly ReactiveTarget[] = ['zoom', 'shake', 'flash', 'invertFlash', 'hue', 'rgbSplit', 'glowSpread', 'cols']
export const LOOK_TARGETS: readonly ReactiveTarget[] = REACTIVE_TARGETS.filter((t) => !EFFECT_TARGETS.includes(t))

/** Targets that flash the whole picture. Intensity never raises them above the rule's own amount (photosensitivity). */
const FLASH_TARGETS: readonly ReactiveTarget[] = ['flash', 'invertFlash']

/** Non-"Strobe" presets and Auto keep flash amounts at or below this (percent of the way to white / to the inverse). */
export const SOFT_FLASH_MAX = 30
export const BAND_LABELS: Record<(typeof BANDS)[number], string> = { bass: 'Bass', mid: 'Mid', treble: 'Treble', level: 'Level', beat: 'Beat' }

/**
 * Contrast exponent for a sensitivity 0..100: 2^((50 - s) / 42), so 50 = 1 (envelopes as analysed), 100 = 0.44 (small
 * movements are lifted: x^0.44 turns 0.1 into 0.36), 0 = 2.3 (only the big hits stand out: 0.5 becomes 0.20). 0 and 1
 * are fixed points, so nothing is clipped and a loud passage never saturates; the envelope keeps its shape.
 */
export function sensitivityExponent(sensitivity: number): number {
  return Math.pow(2, (50 - sensitivity) / 42)
}

/**
 * The envelopes as the rules should see them: a contrast curve x^e set by `sensitivity` (see sensitivityExponent), then
 * an attack/release follower whose times grow with `smoothing` (attack 0..50 ms; release time constant 20 ms + 0.08 s *
 * s + 0.45 s * s^2 with s = smoothing / 100, i.e. 20 ms .. 0.55 s, about 0.12 s at the default 40). Beat pulses already
 * decay (about 0.2 s), so their pulse length follows `smoothing` too: below 30 the tail is squared (smoothing 0 = about
 * half as long, a snappier hit), above 50 a release follower stretches it (smoothing 100 = about twice as long). Run
 * it once per analysis or spec change, not per frame. Returns new arrays; the input is untouched.
 */
export function shapeEnvelopes(env: Envelopes, spec: Pick<ReactiveSpec, 'sensitivity' | 'smoothing'>): Envelopes {
  const e = sensitivityExponent(spec.sensitivity)
  const s = Math.min(1, Math.max(0, spec.smoothing / 100))
  const dt = 1 / env.rate
  const atk = s === 0 ? 1 : 1 - Math.exp(-dt / (s * 0.05))
  const relBase = s === 0 ? 1 : 1 - Math.exp(-dt / (0.02 + 0.08 * s + 0.45 * s * s))
  // Beat pulse length: sharper below smoothing 30, longer above 50 (see above).
  const beatPow = 1 + Math.max(0, (0.3 - s) / 0.3)
  const beatRelease = s <= 0.5 ? 1 : 1 - Math.exp(-dt / ((s - 0.5) * 0.4))
  const shape = (src: Float32Array, release: number, pow = 1): Float32Array => {
    const out = new Float32Array(src.length)
    let y = 0
    for (let i = 0; i < src.length; i++) {
      let x = src[i]!
      if (x > 0) {
        if (e !== 1) x = Math.pow(x, e)
        if (pow !== 1) x = Math.pow(x, pow)
      }
      y += (x - y) * (x > y ? atk : release)
      out[i] = y
    }
    return out
  }
  return {
    rate: env.rate,
    length: env.length,
    bass: shape(env.bass, relBase),
    mid: shape(env.mid, relBase),
    treble: shape(env.treble, relBase),
    level: shape(env.level, relBase),
    beat: shape(env.beat, beatRelease, beatPow),
  }
}

/**
 * `settings` with every rule applied at time `t` (s): target += amount/100 * intensity/100 * envelope(band, t) * (max - min),
 * clamped to the target's range. Intensity (0..300 %, default 100) multiplies every rule's amount, except that it never
 * raises flash / invert flash above 100 % (it can still lower them). `cols` rules do not use that formula: they set
 * `fxCols` (see TARGET_RANGES and `reactiveCols`) and leave `cols` alone. The copy carries `fxTime = t` so shake moves
 * identically in the preview and in exports. `env` should come from shapeEnvelopes. Returns the SAME object when the spec is disabled,
 * has no rules, or `env` is null/empty, so a caller can test `result === settings` to skip work; otherwise a new
 * shallow copy (the input is never modified). Rules on one target add up before clamping.
 */
export function modulate(settings: Settings, spec: ReactiveSpec, env: Envelopes | null, t: number): Settings {
  if (!spec.enabled || spec.rules.length === 0 || !env || env.length === 0) return settings
  const k = (typeof spec.intensity === 'number' && Number.isFinite(spec.intensity) ? Math.max(0, spec.intensity) : INTENSITY_DEFAULT) / 100
  if (k === 0) return settings
  const out: Settings = { ...settings, fxTime: t }
  const delta: Partial<Record<RangeTarget, number>> = {}
  let colsChange = 0
  for (const r of spec.rules) {
    if (r.target === 'cols') {
      colsChange += (r.amount / 100) * k * envelopeAt(env, r.band, t)
      continue
    }
    const range = TARGET_RANGES[r.target]
    if (!range) continue
    const kk = FLASH_TARGETS.includes(r.target) ? Math.min(k, 1) : k
    delta[r.target] = (delta[r.target] ?? 0) + (r.amount / 100) * kk * envelopeAt(env, r.band, t) * (range[1] - range[0])
  }
  for (const key of Object.keys(delta) as RangeTarget[]) {
    const [lo, hi] = TARGET_RANGES[key]
    out[key] = Math.min(hi, Math.max(lo, settings[key] + delta[key]!))
  }
  applyCols(out, settings.cols, colsChange)
  return out
}

/** Puts the effective column count on `out.fxCols` when the summed `cols` change moves it away from the base count. */
function applyCols(out: Settings, base: number, change: number) {
  if (change === 0) return
  const c = reactiveCols(base, change)
  if (c !== base) out.fxCols = c
}

/** One weighted source of modulation: rules + intensity, the envelopes shaped for them, and how much of it applies (0..1). */
export interface ModulationLayer {
  spec: Pick<ReactiveSpec, 'intensity' | 'rules'>
  env: Envelopes | null
  weight: number
}

function layerLive(l: ModulationLayer): boolean {
  if (!(l.weight > 0) || l.spec.rules.length === 0 || !l.env || l.env.length === 0) return false
  const k = typeof l.spec.intensity === 'number' && Number.isFinite(l.spec.intensity) ? Math.max(0, l.spec.intensity) : INTENSITY_DEFAULT
  return k > 0
}

/**
 * Like `modulate`, but with several weighted layers (the global Audio FX fading out while a region's fades in): every layer
 * gives the deltas `modulate` would (flash cap included) times its weight, the deltas of all layers add up, and the sum is
 * clamped once. Layers with weight <= 0, no rules, no envelopes or intensity 0 are skipped (the `enabled` flag is the
 * caller's business). Returns the SAME object when no layer contributes; with one layer of weight 1 the result equals `modulate`.
 */
export function modulateLayers(settings: Settings, layers: readonly ModulationLayer[], t: number): Settings {
  let live = false
  for (let i = 0; i < layers.length; i++) {
    if (layerLive(layers[i]!)) {
      live = true
      break
    }
  }
  if (!live) return settings
  const out: Settings = { ...settings, fxTime: t }
  const delta: Partial<Record<RangeTarget, number>> = {}
  let colsChange = 0
  for (const l of layers) {
    if (!layerLive(l)) continue
    const k = (typeof l.spec.intensity === 'number' && Number.isFinite(l.spec.intensity) ? Math.max(0, l.spec.intensity) : INTENSITY_DEFAULT) / 100
    const w = Math.min(1, l.weight)
    for (const r of l.spec.rules) {
      if (r.target === 'cols') {
        colsChange += (r.amount / 100) * k * envelopeAt(l.env!, r.band, t) * w
        continue
      }
      const range = TARGET_RANGES[r.target]
      if (!range) continue
      const kk = FLASH_TARGETS.includes(r.target) ? Math.min(k, 1) : k
      delta[r.target] = (delta[r.target] ?? 0) + (r.amount / 100) * kk * envelopeAt(l.env!, r.band, t) * (range[1] - range[0]) * w
    }
  }
  for (const key of Object.keys(delta) as RangeTarget[]) {
    const [lo, hi] = TARGET_RANGES[key]
    out[key] = Math.min(hi, Math.max(lo, settings[key] + delta[key]!))
  }
  applyCols(out, settings.cols, colsChange)
  return out
}

export interface ReactivePreset {
  id: string
  label: string
  /** Picker heading. */
  group: string
  /** At most 6 words, for a tooltip. */
  hint: string
  rules: Omit<ReactiveRule, 'id'>[]
  /** Optional: when present, applying the preset also sets them. */
  sensitivity?: number
  smoothing?: number
}

type R = Omit<ReactiveRule, 'id'>
const r = (band: R['band'], target: R['target'], amount: number): R => ({ band, target, amount })

/**
 * Amounts are percent of a target's range at envelope value 1 (zoom: 25 % -> 100 = +25 % scale; shake: 100 = 1.5 cell
 * heights; hue: 100 = 360 degrees; rgbSplit: 100 = 1.5 cell widths; cols: a percentage change of the base column
 * count instead, -50 = half as many columns, +100 = twice as many; the factor is limited to 0.25x..2x). They are tuned against the default look (glow 45,
 * contrast 10, saturation 145, vivid 60, min brightness 35, edge 50) so no target stays at a limit when every band
 * is at 1. Beat rules keep smoothing low: beat pulses only get the attack side of the smoothing, so a long attack
 * would shave their peaks. Flash amounts of every preset except Strobe are at most SOFT_FLASH_MAX (a pulse never
 * reaches full brightness); `Strobe` is the one hard flasher and is named as such.
 */
export const REACTIVE_PRESETS: ReactivePreset[] = [
  // ---- Music
  { id: 'club', label: 'Club / EDM', group: 'Music', hint: 'Kick zoom, glow burst, hat split', sensitivity: 55, smoothing: 15,
    rules: [r('beat', 'zoom', 60), r('beat', 'glow', 55), r('bass', 'glowSpread', 45), r('treble', 'rgbSplit', 30), r('treble', 'vivid', 20)] },
  { id: 'bass-drop', label: 'Bass drop', group: 'Music', hint: 'Bass shakes, zooms and blooms', sensitivity: 60, smoothing: 50,
    rules: [r('bass', 'zoom', 45), r('bass', 'shake', 40), r('bass', 'glow', 45), r('bass', 'glowSpread', 50), r('level', 'vivid', 25)] },
  { id: 'hip-hop', label: 'Hip-hop bounce', group: 'Music', hint: 'Zoom and brightness pop on kick', sensitivity: 55, smoothing: 15,
    rules: [r('beat', 'zoom', 40), r('beat', 'brightness', 30), r('bass', 'brightness', -15), r('bass', 'glow', 35)] },
  { id: 'rock', label: 'Rock', group: 'Music', hint: 'Shake, zoom and soft flash', sensitivity: 50, smoothing: 25,
    rules: [r('beat', 'shake', 45), r('beat', 'zoom', 40), r('beat', 'flash', 30), r('beat', 'glow', 30), r('level', 'contrast', 25), r('mid', 'saturation', 30)] },
  { id: 'pop', label: 'Pop', group: 'Music', hint: 'Colours travel, beat zoom', sensitivity: 50, smoothing: 30,
    rules: [r('level', 'hue', 40), r('beat', 'zoom', 35), r('bass', 'glow', 30), r('mid', 'saturation', 25), r('treble', 'vivid', 20)] },
  { id: 'lofi', label: 'Lo-fi / chill', group: 'Music', hint: 'Slow, soft breathing', sensitivity: 45, smoothing: 85,
    rules: [r('level', 'minBrightness', 25), r('mid', 'saturation', 25), r('bass', 'glow', 20), r('bass', 'glowSpread', 30)] },
  { id: 'acoustic', label: 'Acoustic / vocal', group: 'Music', hint: 'Gentle, follows voice', sensitivity: 55, smoothing: 60,
    rules: [r('mid', 'brightness', 14), r('treble', 'vivid', 25), r('mid', 'saturation', 18), r('mid', 'glowSpread', 25)] },
  { id: 'cinematic', label: 'Cinematic', group: 'Music', hint: 'Swells with long release', sensitivity: 40, smoothing: 90,
    rules: [r('level', 'glow', 35), r('level', 'saturation', 28), r('level', 'contrast', 15), r('level', 'zoom', 16), r('level', 'glowSpread', 40)] },
  { id: 'ambient', label: 'Ambient', group: 'Music', hint: 'Very slow breathing', sensitivity: 35, smoothing: 100,
    rules: [r('level', 'minBrightness', 20), r('mid', 'glow', 25), r('treble', 'vivid', 10), r('level', 'hue', 8), r('level', 'glowSpread', 35)] },
  // ---- Effects
  { id: 'strobe', label: 'Strobe (hard flashes)', group: 'Effects', hint: 'Hard flashes, may trigger seizures', sensitivity: 50, smoothing: 0,
    rules: [r('beat', 'flash', 90), r('beat', 'brightness', 25)] },
  { id: 'zoom-punch', label: 'Zoom punch', group: 'Effects', hint: 'Snap zoom on every kick', sensitivity: 55, smoothing: 0,
    rules: [r('beat', 'zoom', 85), r('beat', 'glow', 30)] },
  { id: 'glitch', label: 'Glitch', group: 'Effects', hint: 'Colour split and shake', sensitivity: 55, smoothing: 5,
    rules: [r('treble', 'rgbSplit', 55), r('beat', 'rgbSplit', 45), r('beat', 'shake', 45), r('beat', 'contrast', 20)] },
  { id: 'hue-trip', label: 'Hue trip', group: 'Effects', hint: 'Colours travel with the sound', sensitivity: 50, smoothing: 55,
    rules: [r('level', 'hue', 70), r('mid', 'hue', 20), r('bass', 'saturation', 20), r('beat', 'glow', 25)] },
  { id: 'invert-hit', label: 'Invert hit', group: 'Effects', hint: 'Brief inversion on the beat', sensitivity: 50, smoothing: 5,
    rules: [r('beat', 'invertFlash', 30), r('beat', 'zoom', 30)] },
  { id: 'heartbeat', label: 'Heartbeat', group: 'Effects', hint: 'Soft thump per beat', sensitivity: 50, smoothing: 20,
    rules: [r('beat', 'zoom', 40), r('beat', 'glow', 45), r('beat', 'contrast', 12), r('beat', 'saturation', 15)] },
  { id: 'colour-wash', label: 'Colour wash', group: 'Effects', hint: 'Colour follows the sound', sensitivity: 50, smoothing: 70,
    rules: [r('bass', 'saturation', 20), r('mid', 'saturation', 15), r('treble', 'vivid', 20), r('level', 'vivid', 10), r('level', 'hue', 20)] },
  { id: 'dark-pulse', label: 'Dark pulse', group: 'Effects', hint: 'Sound darkens, hits pop', sensitivity: 50, smoothing: 25,
    rules: [r('level', 'saturation', -25), r('level', 'minBrightness', -25), r('beat', 'glow', 30), r('beat', 'brightness', 15), r('beat', 'zoom', 25)] },
  { id: 'outline-dance', label: 'Outline dance', group: 'Effects', hint: 'Edges swell (needs outlines)', sensitivity: 55, smoothing: 30,
    rules: [r('bass', 'edgeStrength', 35), r('beat', 'glow', 30), r('mid', 'contrast', 15), r('bass', 'zoom', 20), r('treble', 'rgbSplit', 15)] },
  { id: 'pixel-pump', label: 'Pixel pump', group: 'Effects', hint: 'Chunky pixels on every hit', sensitivity: 55, smoothing: 10,
    rules: [r('beat', 'cols', -45), r('bass', 'cols', -25), r('beat', 'glow', 25)] },
  { id: 'detail-rush', label: 'Detail rush', group: 'Effects', hint: 'Finer detail with highs and level', sensitivity: 55, smoothing: 35,
    rules: [r('treble', 'cols', 55), r('level', 'cols', 30), r('level', 'vivid', 15)] },
  // ---- Basic (the original four; ids are referenced by saved projects)
  { id: 'bass-glow', label: 'Bass glow', group: 'Basic', hint: 'Bass lights and widens the glow', sensitivity: 55, smoothing: 45,
    rules: [r('bass', 'glow', 50), r('bass', 'glowSpread', 35)] },
  { id: 'beat-flash', label: 'Beat flash', group: 'Basic', hint: 'Brief flash on beats', sensitivity: 50, smoothing: 10,
    rules: [r('beat', 'brightness', 30), r('beat', 'glow', 40), r('beat', 'flash', 25)] },
  { id: 'pulse', label: 'Pulse', group: 'Basic', hint: 'Contrast and colour with level', sensitivity: 50, smoothing: 55,
    rules: [r('level', 'contrast', 25), r('level', 'saturation', 30), r('level', 'zoom', 10)] },
  { id: 'shimmer', label: 'Shimmer', group: 'Basic', hint: 'Highs sparkle the colour', sensitivity: 60, smoothing: 25,
    rules: [r('treble', 'vivid', 35), r('treble', 'edgeStrength', 25), r('treble', 'rgbSplit', 20)] },
]

/** Preset groups in display order, each with its presets. */
export function presetGroups(): { group: string; presets: ReactivePreset[] }[] {
  const out: { group: string; presets: ReactivePreset[] }[] = []
  for (const p of REACTIVE_PRESETS) {
    let g = out.find((x) => x.group === p.group)
    if (!g) out.push((g = { group: p.group, presets: [] }))
    g.presets.push(p)
  }
  return out
}

// ---------------------------------------------------------------- Auto

/**
 * How strongly the attacks of the band envelopes repeat at one tempo, 0..1: the highest normalised autocorrelation, at
 * lags of 0.25..1.2 s, of the rises of bass + level + half of treble, high-passed (0.3 s moving mean removed) so slow
 * swells do not count. Dense mixes hide their kicks from the onset detector in extra onsets; this still finds the groove.
 */
function pulseStrength(env: Envelopes): number {
  const n = env.length
  const rate = env.rate
  const lo = Math.round(rate * 0.25)
  const hi = Math.round(rate * 1.2)
  if (n < hi * 3) return 0
  const x = new Float32Array(n)
  for (let i = 1; i < n; i++) {
    x[i] = Math.max(0, env.bass[i]! - env.bass[i - 1]!) + Math.max(0, env.level[i]! - env.level[i - 1]!) + 0.5 * Math.max(0, env.treble[i]! - env.treble[i - 1]!)
  }
  const pre = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i]! + x[i]!
  const w = Math.max(1, Math.round(rate * 0.3))
  const h = new Float32Array(n)
  let v = 0
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - w)
    const b = Math.min(n, i + w + 1)
    h[i] = x[i]! - (pre[b]! - pre[a]!) / (b - a)
    v += h[i]! * h[i]!
  }
  if (v < 1e-9) return 0
  let best = 0
  for (let lag = lo; lag <= hi; lag++) {
    let c = 0
    for (let i = lag; i < n; i++) c += h[i]! * h[i - lag]!
    if (c / v > best) best = c / v
  }
  return Math.min(1, best)
}

export interface ReactiveSuggestion {
  /** The library preset the rules were derived from (the rules themselves are retuned, so they usually match none). */
  presetId?: string
  rules: Omit<ReactiveRule, 'id'>[]
  sensitivity: number
  smoothing: number
  /** At most 8 words, shown as status. */
  why: string
}

/** Largest push (percent of range) Auto will give a target upwards / downwards, so default looks do not hit a limit. `cols` is 0 both ways: Auto never picks it. */
const AUTO_CAP_UP: Record<ReactiveTarget, number> = {
  glow: 60, brightness: 50, contrast: 45, saturation: 55, vivid: 35, minBrightness: 55, edgeStrength: 50,
  zoom: 65, shake: 50, flash: SOFT_FLASH_MAX, invertFlash: SOFT_FLASH_MAX, hue: 70, rgbSplit: 55, glowSpread: 60, cols: 0,
}
const AUTO_CAP_DOWN: Record<ReactiveTarget, number> = {
  glow: 40, brightness: 50, contrast: 50, saturation: 45, vivid: 50, minBrightness: 40, edgeStrength: 50,
  zoom: 0, shake: 0, flash: 0, invertFlash: 0, hue: 0, rgbSplit: 0, glowSpread: 0, cols: 0,
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

function fromPreset(id: string, scale: number, sensitivity: number, smoothing: number, why: string): ReactiveSuggestion {
  const p = REACTIVE_PRESETS.find((x) => x.id === id)!
  // Level-driven rules follow the dynamics directly; band and beat rules only half as strongly (in log terms).
  const rules = p.rules.map((x) => {
    const k = x.band === 'level' ? scale : Math.sqrt(scale)
    const a = Math.round(x.amount * k)
    return { band: x.band, target: x.target, amount: clamp(a, -AUTO_CAP_DOWN[x.target], AUTO_CAP_UP[x.target]) }
  })
  return { presetId: id, rules, sensitivity: Math.round(clamp(sensitivity, 0, 100)), smoothing: Math.round(clamp(smoothing, 0, 100)), why }
}

/**
 * Picks and tunes a rule set from the analysed sound. Deterministic, a few passes over the envelopes. Features: onsets per
 * second and their regularity (coefficient of variation of the gaps), how strongly the attacks repeat at one tempo, bass /
 * treble share of the band energy, the spread (std) of `level` as dynamics, and the share of near-silent frames (the
 * shares, level mean / std and silence come from `env.stats`, the plain measurement the contrast-recovered arrays no
 * longer carry). The band envelopes now move on any material, so amounts are only nudged (+-15 %) by dynamics: compressed
 * material slightly stronger, very dynamic material slightly smaller with more smoothing. Empty or silent envelopes give
 * a gentle default.
 */
export function suggestReactive(env: Envelopes | null): ReactiveSuggestion {
  const n = env?.length ?? 0
  const gentle = (why: string): ReactiveSuggestion => ({
    rules: [{ band: 'level', target: 'glow', amount: 20 }, { band: 'level', target: 'saturation', amount: 15 }],
    sensitivity: 50, smoothing: 55, why,
  })
  if (!env || n < 30) return gentle('No sound to analyse')

  // Whole-track figures: the analysis measures them on the plain band envelopes (the arrays above are contrast-recovered
  // and say nothing about absolute band shares); envelopes without them are measured from the arrays themselves.
  let sL = 0, sL2 = 0, sB = 0, sM = 0, sT = 0, quiet = 0
  const st = env.stats
  if (!st) {
    for (let i = 0; i < n; i++) {
      const l = env.level[i]!
      sL += l
      sL2 += l * l
      sB += env.bass[i]!
      sM += env.mid[i]!
      sT += env.treble[i]!
      if (l < 0.08) quiet++
    }
  }
  let onsets = 0, lastOn = -1, gaps = 0, gapSum = 0, gapSq = 0
  for (let i = 1; i < n; i++) {
    const b = env.beat[i]!
    if (b >= 0.55 && b - env.beat[i - 1]! > 0.25) {
      onsets++
      if (lastOn >= 0) {
        const g = (i - lastOn) / env.rate
        gaps++
        gapSum += g
        gapSq += g * g
      }
      lastOn = i
    }
  }
  const meanL = st ? st.levelMean : sL / n
  const std = st ? st.levelStd : Math.sqrt(Math.max(0, sL2 / n - meanL * meanL))
  if (st) {
    sB = st.bassMean
    sM = st.midMean
    sT = st.trebleMean
    quiet = st.quiet * n
  }
  const bands = sB + sM + sT
  if (meanL < 0.03 || bands < 1e-6) return gentle('Silent or very quiet')
  const bassShare = sB / bands
  const midShare = sM / bands
  const trebleShare = sT / bands
  const silence = quiet / n
  const rate = onsets / (n / env.rate)
  const gapMean = gaps > 0 ? gapSum / gaps : 0
  const cv = gaps > 1 ? Math.sqrt(Math.max(0, gapSq / gaps - gapMean * gapMean)) / gapMean : 9
  // Onsets in noise-like or speech-like sound are irregular and not bass-led: do not trust them as a beat.
  // A repeating pattern of attacks in full-band material (bass and hats both present) is a beat even when the onset
  // detector also fires on many other hits (dense, compressed rock) and the gaps look irregular.
  const groove = onsets >= 8 && rate >= 0.7 && bassShare >= 0.3 && trebleShare >= 0.1 ? pulseStrength(env) : 0
  const hasBeat = onsets >= 8 && rate >= 0.7 && (cv < 0.5 || bassShare >= 0.4 || groove >= 0.5)
  const steady = hasBeat && (cv < 0.4 || groove >= 0.6)

  const scale = clamp(0.18 / Math.max(std, 0.05), 0.85, 1.15)
  const smoothAdd = std > 0.25 ? 10 : std < 0.1 ? -5 : 0

  if (silence >= 0.12 && bassShare < 0.35 && midShare >= 0.3 && midShare >= trebleShare * 0.8 && !steady) return fromPreset('acoustic', scale, 55, 60 + smoothAdd, 'Voice-like, with pauses')
  if (steady && bassShare >= 0.45 && rate >= 1.5) return fromPreset('club', scale, 55, 20, 'Steady beat, heavy bass')
  if (hasBeat && bassShare >= 0.5 && (rate < 0.9 || cv >= 0.5)) return fromPreset('bass-drop', scale, 60, 65 + smoothAdd, 'Slow, heavy bass hits')
  if (hasBeat && bassShare >= 0.4) return fromPreset('hip-hop', scale, 55, 15, cv >= 0.4 ? 'Irregular beat, strong bass' : 'Steady beat, strong bass')
  if (hasBeat) {
    if (std < 0.2 && meanL > 0.5) return fromPreset('rock', scale, 50, 30, 'Loud, compressed, beat-driven')
    return fromPreset('pop', scale, 50, 35 + smoothAdd, steady ? 'Steady beat, balanced sound' : 'Beat with balanced sound')
  }
  if (std >= 0.2) return fromPreset('cinematic', scale, 40, 90, 'Dynamic, little beat')
  if (meanL < 0.3 || trebleShare < 0.15) return fromPreset('ambient', scale, 35, 100, 'Dark, slow, no beat')
  return fromPreset('lofi', scale, 45, 85, 'Steady texture, no beat')
}

/** Fresh rules (new ids) from a preset, capped at MAX_RULES. */
export function presetRules(preset: ReactivePreset): ReactiveRule[] {
  const taken = new Set<string>()
  return preset.rules.slice(0, MAX_RULES).map((r) => {
    const id = newId('r', taken)
    taken.add(id)
    return { ...r, id }
  })
}

/**
 * The live preview for people who asked for less motion (prefers-reduced-motion): zoom, shake and both flashes scaled
 * down to `k` of their value. Returns the same object when none of them is on. Exports never call this.
 */
export function calmMotion(s: Settings, k = 0.25): Settings {
  if (!(s.zoom > 0 || s.shake > 0 || s.flash > 0 || s.invertFlash > 0)) return s
  return { ...s, zoom: s.zoom * k, shake: s.shake * k, flash: s.flash * k, invertFlash: s.invertFlash * k }
}
