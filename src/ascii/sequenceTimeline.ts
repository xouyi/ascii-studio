// A sequence of pictures and clips on one track: the data model (what is saved with the project) and the pure time
// maths (clip start times, total length, what is on screen at a time, blend factors, where each clip's sound goes).
// No DOM, no Vue, nothing touched at module load: runs under Bun.

import type { Pcm } from './audio/types'

export type SeqKind = 'image' | 'gif' | 'video'
export type TransitionKind = 'cut' | 'crossfade' | 'fade'
export const TRANSITION_KINDS: readonly TransitionKind[] = ['cut', 'crossfade', 'fade']

/** Most clips on the picture track. */
export const MAX_SEQ_CLIPS = 12
/** A picture's default and allowed length (s). */
export const DEFAULT_IMAGE_LENGTH = 3
export const MIN_IMAGE_LENGTH = 0.2
export const MAX_IMAGE_LENGTH = 600
/** Transition length range (s) and default. The length actually used is also limited by the neighbours (see layoutSequence). */
export const MIN_TRANSITION = 0.1
export const MAX_TRANSITION = 2
export const DEFAULT_TRANSITION = 0.5
/** Shortest trimmed GIF / video clip (s). */
export const MIN_CLIP_LENGTH = 0.1
/** A transition shorter than this after clamping is a cut. */
const MIN_EFFECTIVE = 0.02
/** Sound ramp (s) on each side of a hard cut, so two trimmed sounds do not click. */
export const CUT_RAMP = 0.004
/** The sequence's sound is built for at most this long (the engine's own mix cap, see audio/types MAX_MIX_SECONDS). */
export const MAX_SEQ_SOUND_SECONDS = 15 * 60

/** Slow constant movement of a picture clip (applied to the source picture, before the ASCII conversion). */
export type SeqMotion = 'none' | 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right'
export const SEQ_MOTIONS: readonly { value: SeqMotion; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'zoom-in', label: 'Zoom in' },
  { value: 'zoom-out', label: 'Zoom out' },
  { value: 'pan-left', label: 'Pan left' },
  { value: 'pan-right', label: 'Pan right' },
]
export const cleanMotion = (v: unknown): SeqMotion => (SEQ_MOTIONS.some((m) => m.value === v) ? (v as SeqMotion) : 'none')
const ZOOM_END = 1.15
const PAN_SCALE = 1.12

/** Scale (about the centre) and horizontal shift (fraction of the width) of a moving picture at progress p (0..1, linear). */
export function motionTransform(motion: SeqMotion, p: number): { scale: number; dx: number } {
  const q = clamp(fin(p, 0), 0, 1)
  switch (motion) {
    case 'zoom-in':
      return { scale: 1 + (ZOOM_END - 1) * q, dx: 0 }
    case 'zoom-out':
      return { scale: ZOOM_END - (ZOOM_END - 1) * q, dx: 0 }
    case 'pan-left': // the picture slides left: the view moves right
      return { scale: PAN_SCALE, dx: (PAN_SCALE - 1) / 2 - (PAN_SCALE - 1) * q }
    case 'pan-right':
      return { scale: PAN_SCALE, dx: -(PAN_SCALE - 1) / 2 + (PAN_SCALE - 1) * q }
    default:
      return { scale: 1, dx: 0 }
  }
}

export interface SeqTransition {
  kind: TransitionKind
  /** Wanted length (s); MIN_TRANSITION..MAX_TRANSITION. */
  duration: number
}
export interface SeqTrim {
  start: number
  end: number
}
export interface SeqClipSpec {
  id: string
  name: string
  kind: SeqKind
  /** Pictures only: how long it is shown (s). null = DEFAULT_IMAGE_LENGTH. */
  length: number | null
  /** GIFs and videos: the kept part of the file (s of the file); null = all of it. */
  trim: SeqTrim | null
  /** The transition into the next clip (the last clip's is unused). */
  after: SeqTransition
  /** Pictures only; absent = 'none'. */
  motion?: SeqMotion
}
export interface SequenceSpec {
  clips: SeqClipSpec[]
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
const fin = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)

export function defaultTransition(): SeqTransition {
  return { kind: 'cut', duration: DEFAULT_TRANSITION }
}
export function cleanTransition(t: unknown): SeqTransition {
  const r = t as Partial<SeqTransition> | null
  const kind = r && (TRANSITION_KINDS as readonly unknown[]).includes(r.kind) ? (r.kind as TransitionKind) : 'cut'
  return { kind, duration: clamp(fin(r?.duration, DEFAULT_TRANSITION), MIN_TRANSITION, MAX_TRANSITION) }
}
export function cleanImageLength(v: unknown): number {
  return Math.round(clamp(fin(v, DEFAULT_IMAGE_LENGTH), MIN_IMAGE_LENGTH, MAX_IMAGE_LENGTH) * 1000) / 1000
}

export function cloneSequence(s: SequenceSpec): SequenceSpec {
  return {
    clips: s.clips.map((c) => ({
      id: c.id,
      name: c.name,
      kind: c.kind,
      length: c.length,
      trim: c.trim ? { start: c.trim.start, end: c.trim.end } : null,
      after: { kind: c.after.kind, duration: c.after.duration },
      ...(c.motion && c.motion !== 'none' ? { motion: c.motion } : {}),
    })),
  }
}

/** Validates stored data. Null when there is no clip left. Ids are made unique and the count is capped. */
export function sanitizeSequence(raw: unknown): SequenceSpec | null {
  const r = raw as { clips?: unknown } | null
  if (!r || typeof r !== 'object' || !Array.isArray(r.clips)) return null
  const out: SeqClipSpec[] = []
  const seen = new Set<string>()
  for (const c of r.clips) {
    if (out.length >= MAX_SEQ_CLIPS) break
    const x = c as Partial<SeqClipSpec> | null
    if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !x.id || x.id.length > 64 || seen.has(x.id)) continue
    const kind: SeqKind = x.kind === 'gif' || x.kind === 'video' ? x.kind : 'image'
    let trim: SeqTrim | null = null
    const t = x.trim
    if (kind !== 'image' && t && typeof t === 'object' && Number.isFinite(t.start) && Number.isFinite(t.end)) {
      const start = Math.max(0, t.start)
      if (t.end - start >= MIN_CLIP_LENGTH - 1e-4) trim = { start, end: t.end }
    }
    seen.add(x.id)
    out.push({
      id: x.id,
      name: typeof x.name === 'string' && x.name ? x.name.slice(0, 200) : 'Clip',
      kind,
      length: kind === 'image' ? (x.length == null ? null : cleanImageLength(x.length)) : null,
      trim,
      after: cleanTransition(x.after),
      ...(kind === 'image' && cleanMotion(x.motion) !== 'none' ? { motion: cleanMotion(x.motion) } : {}),
    })
  }
  return out.length > 0 ? { clips: out } : null
}

/** How long a clip plays on the timeline (s). `native` = the file's own duration (0 for a picture). */
export function clipLength(c: Pick<SeqClipSpec, 'kind' | 'length' | 'trim'>, native: number): number {
  if (c.kind === 'image') return c.length == null ? DEFAULT_IMAGE_LENGTH : cleanImageLength(c.length)
  const d = Number.isFinite(native) && native > 0 ? native : MIN_CLIP_LENGTH
  if (c.trim) return Math.max(MIN_CLIP_LENGTH, Math.min(c.trim.end, d) - Math.min(c.trim.start, d))
  return d
}
/** Where a clip's own timeline starts in the file (s). */
export function clipSourceIn(c: Pick<SeqClipSpec, 'kind' | 'trim'>): number {
  return c.kind === 'image' || !c.trim ? 0 : c.trim.start
}

// ------------------------------------------------------------------------------ layout

export interface SeqLayout {
  /** Seconds each clip plays. */
  lens: number[]
  /** Start of each clip on the sequence timeline. */
  starts: number[]
  /** Effective transition length after clip i (0 = cut), for i in 0..n-2. */
  d: number[]
  /** Effective kind after clip i ('cut' when d is 0). */
  kinds: TransitionKind[]
  /** Length of the whole sequence. */
  total: number
}

/**
 * The effective length of the transition after clip i: the wanted one (MIN_TRANSITION..MAX_TRANSITION), but at most half
 * of the shorter neighbour, so the two transitions of one clip never meet. 0 for a cut or when too little is left.
 */
export function effectiveTransition(t: SeqTransition, lenA: number, lenB: number): number {
  if (t.kind === 'cut') return 0
  const wanted = clamp(fin(t.duration, DEFAULT_TRANSITION), MIN_TRANSITION, MAX_TRANSITION)
  const d = Math.min(wanted, Math.min(lenA, lenB) / 2)
  return d >= MIN_EFFECTIVE ? d : 0
}

/** Clip start times and the total length. A crossfade overlaps its two clips (the total is shorter by that much); a fade through black does not. */
export function layoutSequence(lens: readonly number[], transitions: readonly SeqTransition[]): SeqLayout {
  const n = lens.length
  const L = lens.map((v) => (Number.isFinite(v) && v > 0 ? v : MIN_CLIP_LENGTH))
  const d: number[] = []
  const kinds: TransitionKind[] = []
  const starts: number[] = []
  let at = 0
  for (let i = 0; i < n; i++) {
    starts.push(at)
    if (i < n - 1) {
      const t = transitions[i] ?? defaultTransition()
      const e = effectiveTransition(t, L[i]!, L[i + 1]!)
      d.push(e)
      kinds.push(e > 0 ? t.kind : 'cut')
      at += L[i]! - (e > 0 && t.kind === 'crossfade' ? e : 0)
    }
  }
  const total = n === 0 ? 0 : starts[n - 1]! + L[n - 1]!
  return { lens: L, starts, d, kinds, total }
}

/** Sequence time of the boundary between clip i and i + 1 (the middle of a crossfade's overlap). */
export function boundaryTime(L: SeqLayout, i: number): number {
  const next = L.starts[i + 1]
  if (next === undefined) return L.total
  return L.kinds[i] === 'crossfade' ? next + L.d[i]! / 2 : next
}

export interface SeqSegment {
  /** Which clip. */
  index: number
  /** Time inside the clip (s, from its own start; always below its length). */
  local: number
  /** Opacity to draw it with (a crossfade's incoming clip, or a clip fading to / from black). */
  alpha: number
  /** True when the picture is faded through black: draw it over black. */
  black: boolean
}

const END_GUARD = 1e-3
const localOf = (L: SeqLayout, i: number, t: number) => clamp(t - L.starts[i]!, 0, Math.max(0, L.lens[i]! - END_GUARD))

/**
 * What the picture is at sequence time `t` (bottom first): one clip, or two during a crossfade (the lower one fully, the
 * upper one at `alpha` = blend factor 0..1 growing across the overlap). Through-black fades give one clip with alpha < 1.
 * `t` is kept inside [0, total]; the same `t` always gives the same answer.
 */
export function segmentsAt(L: SeqLayout, t: number): SeqSegment[] {
  const n = L.lens.length
  if (n === 0) return []
  const tt = clamp(fin(t, 0), 0, L.total)
  let k = 0
  for (let i = 1; i < n; i++) if (L.starts[i]! <= tt + 1e-9) k = i
  if (k > 0 && L.kinds[k - 1] === 'crossfade' && tt < L.starts[k - 1]! + L.lens[k - 1]! - 1e-9) {
    const p = clamp((tt - L.starts[k]!) / L.d[k - 1]!, 0, 1)
    return [
      { index: k - 1, local: localOf(L, k - 1, tt), alpha: 1, black: false },
      { index: k, local: localOf(L, k, tt), alpha: p, black: false },
    ]
  }
  const local = localOf(L, k, tt)
  let alpha = 1
  if (k > 0 && L.kinds[k - 1] === 'fade') {
    const h = L.d[k - 1]! / 2
    if (local < h) alpha = Math.min(alpha, local / h)
  }
  if (k < n - 1 && L.kinds[k] === 'fade') {
    const h = L.d[k]! / 2
    const rem = L.lens[k]! - local
    if (rem < h) alpha = Math.min(alpha, rem / h)
  }
  alpha = clamp(alpha, 0, 1)
  return [{ index: k, local, alpha, black: alpha < 1 }]
}

/** Clips that are on screen at some moment of [from, to] (sequence time); used to know which sources to prepare. */
export function clipsBetween(L: SeqLayout, from: number, to: number): number[] {
  const out: number[] = []
  for (let i = 0; i < L.lens.length; i++) if (L.starts[i]! <= to && L.starts[i]! + L.lens[i]! >= from) out.push(i)
  return out
}

// ------------------------------------------------------------------------------ sound

/** Length (s) of the fade-in at the start of clip i's sound: matches its picture. */
export function rampIn(L: SeqLayout, i: number): number {
  if (i <= 0) return 0
  const d = L.d[i - 1]!
  if (L.kinds[i - 1] === 'crossfade') return d
  if (L.kinds[i - 1] === 'fade') return d / 2
  return CUT_RAMP
}
/** Length (s) of the fade-out at the end of clip i's sound. */
export function rampOut(L: SeqLayout, i: number): number {
  if (i >= L.lens.length - 1) return 0
  const d = L.d[i]!
  if (L.kinds[i] === 'crossfade') return d
  if (L.kinds[i] === 'fade') return d / 2
  return CUT_RAMP
}
/** Gain of clip i's sound at `local` seconds into the clip (linear ramps; a crossfade's two sounds sum to 1). */
export function clipGain(L: SeqLayout, i: number, local: number): number {
  const a = rampIn(L, i)
  const b = rampOut(L, i)
  let g = 1
  if (a > 0 && local < a) g *= Math.max(0, local) / a
  const rem = L.lens[i]! - local
  if (b > 0 && rem < b) g *= Math.max(0, rem) / b
  return g
}

export interface SeqSoundSource {
  /** Where the clip's sound begins in the file (s). */
  srcIn: number
  /** True when this clip may have sound (a video). */
  mayHaveSound: boolean
}

/**
 * Builds the sequence's one "original" sound: each clip's sound is copied from `srcIn` for its length to the clip's start,
 * with the ramps of its transitions (overlapping crossfades add up). `load(i)` gives clip i's decoded sound (or null:
 * none); it is called one clip at a time and the result is dropped after copying, so only one full decode lives at once.
 * Returns null when no clip has sound. Stereo at `rate`; at most MAX_SEQ_SOUND_SECONDS long.
 */
export async function buildSequenceSound(
  L: SeqLayout,
  sources: readonly SeqSoundSource[],
  load: (i: number) => Promise<Pcm | null>,
  rate: number,
  isStale: () => boolean = () => false,
  /** Makes the two zeroed output channels of `n` samples (lazily, only when some clip has sound); default plain arrays. */
  alloc: (n: number) => [Float32Array, Float32Array] = (n) => [new Float32Array(n), new Float32Array(n)],
): Promise<Pcm | null> {
  const seconds = Math.min(L.total, MAX_SEQ_SOUND_SECONDS)
  const n = Math.round(seconds * rate)
  if (n <= 0) return null
  let left: Float32Array | null = null
  let right: Float32Array | null = null
  for (let i = 0; i < L.lens.length; i++) {
    if (isStale()) return null
    if (!sources[i]?.mayHaveSound) continue
    const pcm = await load(i)
    if (isStale()) return null
    if (!pcm || pcm.channels.length === 0 || pcm.channels[0]!.length === 0) continue
    if (!left || !right) [left, right] = alloc(n)
    const srcL = pcm.channels[0]!
    const srcR = pcm.channels[1] ?? srcL
    const same = pcm.sampleRate === rate
    const ratio = pcm.sampleRate / rate
    const o0 = sources[i]!.srcIn * pcm.sampleRate
    const s0 = Math.round(L.starts[i]! * rate)
    const count = Math.round(L.lens[i]! * rate)
    const inN = Math.round(rampIn(L, i) * rate)
    const outN = Math.round(rampOut(L, i) * rate)
    for (let k = Math.max(0, -s0); k < count && s0 + k < n; k++) {
      let a: number
      let b: number
      if (same) {
        const p = Math.round(o0) + k
        if (p >= srcL.length) break
        a = srcL[p]!
        b = srcR[p]!
      } else {
        const p = o0 + k * ratio
        const i0 = Math.floor(p)
        if (i0 >= srcL.length) break
        const f = p - i0
        const j = Math.min(i0 + 1, srcL.length - 1)
        a = srcL[i0]! + (srcL[j]! - srcL[i0]!) * f
        b = srcR[i0]! + (srcR[j]! - srcR[i0]!) * f
      }
      let g = 1
      if (inN > 0 && k < inN) g *= k / inN
      const rem = count - k
      if (outN > 0 && rem < outN) g *= rem / outN
      left[s0 + k] = left[s0 + k]! + a * g
      right[s0 + k] = right[s0 + k]! + b * g
    }
  }
  return left && right ? { sampleRate: rate, channels: [left, right] } : null
}
