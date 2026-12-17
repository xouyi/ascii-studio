// Audio model shared by the mixer, the analyser, the reactive modulator and the UI. Framework-free:
// no DOM, no Web Audio, nothing touched at module load, so it runs under Bun.
import { sanitizeCode, type CodeSpec } from '../codePanel'
import { sanitizeFxRegions, sanitizeLookRegions, sanitizeTextRegions, type FxRegion, type LookRegion, type TextRegion } from '../regions'

/** Planar float PCM, samples in -1..1. 1 or 2 channels of equal length. */
export interface Pcm {
  sampleRate: number
  channels: Float32Array[]
}

/** The engine's working sample rate (Hz): mixes, decoded clips and exports use it. */
export const ENGINE_RATE = 48000

// ---------------------------------------------------------------- limits (all exported, all enforced by sanitizeAudioSpec)
export const MAX_CLIPS = 16
export const MAX_RULES = 12
/** Gain range of clips, the original and the master (1 = unchanged). */
export const MAX_GAIN = 2
/** Shortest audible clip (s); trims and splits never go below it. */
export const MIN_CLIP_DURATION = 0.05
/** Longest clip duration (s) a spec may hold. */
export const MAX_CLIP_SECONDS = 3600
/** Latest start (s) of a clip on the timeline. */
export const MAX_CLIP_START = 36000
/**
 * Earliest start (s) of a clip. Negative: the video was trimmed at its start, so the clip begins before the first kept
 * frame (the part before 0 is simply not heard). Starts never go below minus the position of the cut in the source.
 */
export const MIN_CLIP_START = -MAX_CLIP_START
export const MAX_NAME_LENGTH = 120
export const MAX_ID_LENGTH = 64
/** Largest audio file accepted by addClipFromFile (bytes). */
export const MAX_AUDIO_FILE_BYTES = 60 * 1024 * 1024
/** Longest decoded clip audio accepted (s). */
export const MAX_AUDIO_SECONDS = 20 * 60
/** The mix (and so the export audio) is built for at most this many seconds. */
export const MAX_MIX_SECONDS = 15 * 60

// ---------------------------------------------------------------- spec

/** One piece of added audio on the timeline. All times are seconds. */
export interface AudioClipSpec {
  id: string
  name: string
  /** Where the clip begins on the timeline (>= 0). */
  start: number
  /** How far into the clip's own audio it begins (>= 0). */
  offset: number
  /** Audible length: the clip occupies [start, start + duration) on the timeline. */
  duration: number
  /** 0..2, 1 = unchanged. */
  gain: number
  /** Fade lengths (s), each 0..duration. */
  fadeIn: number
  fadeOut: number
  muted: boolean
}

/**
 * The video's own sound. It is in step with the picture, so it can only be cut, never slid: `from` / `to` limit where it
 * is audible, in seconds of the (trimmed) timeline, `null` = the start / the end of the sound. Fades are measured
 * from those cuts. Records saved before these fields existed have none and sound exactly as before.
 */
export interface OriginalSpec {
  /** 0..2, 1 = unchanged. */
  gain: number
  muted: boolean
  from: number | null
  to: number | null
  /** Fade lengths (s), 0 = none; at use they are limited to the audible length. */
  fadeIn: number
  fadeOut: number
}

/** The audible extent of the video's own sound on the timeline, [from, to) in seconds; empty when to <= from. `soundLength` = length of the decoded sound. */
export function originalWindow(o: Pick<OriginalSpec, 'from' | 'to'>, soundLength: number): { from: number; to: number } {
  const len = Number.isFinite(soundLength) ? Math.max(0, soundLength) : 0
  const from = typeof o.from === 'number' && Number.isFinite(o.from) ? Math.max(0, o.from) : 0
  const to = typeof o.to === 'number' && Number.isFinite(o.to) ? Math.min(len, Math.max(0, o.to)) : len
  return { from: Math.min(from, len), to }
}

/**
 * Looks and effects that can follow the sound. Charset, font and the rest of the layout never can. `cols` is the one
 * exception: it changes the density of the characters but never the output's pixel size (see `reactiveCols`).
 */
export const REACTIVE_TARGETS = [
  'glow', 'brightness', 'contrast', 'saturation', 'vivid', 'minBrightness', 'edgeStrength',
  'zoom', 'shake', 'flash', 'invertFlash', 'hue', 'rgbSplit', 'glowSpread', 'cols',
] as const
export type ReactiveTarget = (typeof REACTIVE_TARGETS)[number]

/** Envelope sources: three spectral bands, overall level, and decaying pulses on bass hits. */
export const BANDS = ['bass', 'mid', 'treble', 'level', 'beat'] as const
export type Band = (typeof BANDS)[number]

/**
 * `amount` percent (-100..100) of the target's full range is added at envelope value 1. For `cols` it is a percentage
 * change of the BASE column count instead (+100 = double, -50 = half).
 */
export interface ReactiveRule {
  id: string
  band: Band
  target: ReactiveTarget
  amount: number
}

/** Master multiplier on every rule's amount, percent. */
export const INTENSITY_MIN = 0
export const INTENSITY_MAX = 300
export const INTENSITY_DEFAULT = 100

export interface ReactiveSpec {
  enabled: boolean
  /** 0..300 percent, 100 = the rules as set. Multiplies every rule's amount (flash targets: see modulate). Absent in old saves = 100. */
  intensity: number
  /** 0..100, 50 = neutral. Gain on the envelopes (2^((s-50)/25): 0.25x .. 4x, clipped at 1). */
  sensitivity: number
  /** 0..100. 0 = raw envelopes, 100 = slow release (about half a second) and soft attack. */
  smoothing: number
  rules: ReactiveRule[]
}

export interface AudioSpec {
  /** Always 1 (kept for the mix and the player; no longer user-editable). */
  masterGain: number
  original: OriginalSpec
  clips: AudioClipSpec[]
  reactive: ReactiveSpec
  /** Spans of the timeline with their own look (never overlap, sorted by start). Absent in old saves = []. */
  lookRegions: LookRegion[]
  /** Spans with their own sound-reactive rules instead of `reactive`'s (never overlap, sorted by start). Absent in old saves = []. */
  fxRegions: FxRegion[]
  /** Captions written into the grid (never overlap, sorted by start). Absent in old saves = []. */
  textRegions: TextRegion[]
  /** The code panel over the bottom of the picture. Absent in old saves = null. */
  code: CodeSpec | null
}

export function defaultAudioSpec(): AudioSpec {
  return {
    masterGain: 1,
    original: { gain: 1, muted: false, from: null, to: null, fadeIn: 0, fadeOut: 0 },
    clips: [],
    reactive: { enabled: false, intensity: INTENSITY_DEFAULT, sensitivity: 50, smoothing: 40, rules: [] },
    lookRegions: [],
    fxRegions: [],
    textRegions: [],
    code: null,
  }
}

// ---------------------------------------------------------------- sanitising (data comes back from IndexedDB)

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}
function clampNum(v: unknown, min: number, max: number, def: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def
}
function str(v: unknown, max: number, def: string): string {
  return typeof v === 'string' && v.length > 0 ? v.slice(0, max) : def
}

export function sanitizeClip(v: unknown): AudioClipSpec | null {
  if (!isObj(v)) return null
  if (typeof v.id !== 'string' || !v.id) return null
  if (![v.start, v.offset, v.duration].every((n) => typeof n === 'number' && Number.isFinite(n))) return null
  const duration = clampNum(v.duration, MIN_CLIP_DURATION, MAX_CLIP_SECONDS, MIN_CLIP_DURATION)
  return {
    id: v.id.slice(0, MAX_ID_LENGTH),
    name: str(v.name, MAX_NAME_LENGTH, 'Audio'),
    start: clampNum(v.start, MIN_CLIP_START, MAX_CLIP_START, 0),
    offset: clampNum(v.offset, 0, MAX_CLIP_SECONDS * 4, 0),
    duration,
    gain: clampNum(v.gain, 0, MAX_GAIN, 1),
    fadeIn: clampNum(v.fadeIn, 0, duration, 0),
    fadeOut: clampNum(v.fadeOut, 0, duration, 0),
    muted: v.muted === true,
  }
}

export function sanitizeRule(v: unknown): ReactiveRule | null {
  if (!isObj(v)) return null
  if (!(BANDS as readonly unknown[]).includes(v.band) || !(REACTIVE_TARGETS as readonly unknown[]).includes(v.target)) return null
  if (typeof v.amount !== 'number' || !Number.isFinite(v.amount)) return null
  return {
    id: str(v.id, MAX_ID_LENGTH, ''),
    band: v.band as Band,
    target: v.target as ReactiveTarget,
    amount: clampNum(v.amount, -100, 100, 0),
  }
}

/** A valid AudioSpec from anything: bad fields take defaults, junk clips and rules are dropped, ids made unique, counts capped. */
export function sanitizeAudioSpec(data: unknown): AudioSpec {
  const out = defaultAudioSpec()
  if (!isObj(data)) return out
  // The exported mix has no master control (listening volume is the preview volume): older saves' value is ignored.
  out.masterGain = 1
  if (isObj(data.original)) {
    out.original.gain = clampNum(data.original.gain, 0, MAX_GAIN, 1)
    out.original.muted = data.original.muted === true
    const o = data.original
    out.original.from = typeof o.from === 'number' && Number.isFinite(o.from) && o.from > 0 ? Math.min(o.from, MAX_CLIP_SECONDS) : null
    out.original.to = typeof o.to === 'number' && Number.isFinite(o.to) && o.to >= 0 ? Math.min(o.to, MAX_CLIP_SECONDS) : null
    out.original.fadeIn = clampNum(o.fadeIn, 0, MAX_CLIP_SECONDS, 0)
    out.original.fadeOut = clampNum(o.fadeOut, 0, MAX_CLIP_SECONDS, 0)
  }
  if (Array.isArray(data.clips)) {
    const seen = new Set<string>()
    for (const c of data.clips) {
      if (out.clips.length >= MAX_CLIPS) break
      const clip = sanitizeClip(c)
      if (!clip || seen.has(clip.id)) continue
      seen.add(clip.id)
      out.clips.push(clip)
    }
  }
  if (isObj(data.reactive)) {
    const r = data.reactive
    out.reactive.enabled = r.enabled === true
    out.reactive.intensity = clampNum(r.intensity, INTENSITY_MIN, INTENSITY_MAX, INTENSITY_DEFAULT)
    out.reactive.sensitivity = clampNum(r.sensitivity, 0, 100, 50)
    out.reactive.smoothing = clampNum(r.smoothing, 0, 100, 40)
    if (Array.isArray(r.rules)) {
      const seen = new Set<string>()
      for (const x of r.rules) {
        if (out.reactive.rules.length >= MAX_RULES) break
        const rule = sanitizeRule(x)
        if (!rule) continue
        if (!rule.id || seen.has(rule.id)) rule.id = newId('r', seen)
        seen.add(rule.id)
        out.reactive.rules.push(rule)
      }
    }
  }
  out.lookRegions = sanitizeLookRegions(data.lookRegions)
  out.fxRegions = sanitizeFxRegions(data.fxRegions)
  out.textRegions = sanitizeTextRegions(data.textRegions)
  out.code = sanitizeCode(data.code)
  return out
}

let idCounter = 0
/** A fresh id like "c-k3j9x2-1"; `taken` (optional) is avoided. */
export function newId(prefix: string, taken?: { has(id: string): boolean }): string {
  for (;;) {
    const id = `${prefix}-${Math.random().toString(36).slice(2, 8)}-${(++idCounter).toString(36)}`
    if (!taken || !taken.has(id)) return id
  }
}
