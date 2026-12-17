// Pure clip editing rules (the store calls these; scripts test them).
import { MAX_CLIP_SECONDS, MAX_CLIP_START, MAX_MIX_SECONDS, MIN_CLIP_DURATION, MIN_CLIP_START, MAX_GAIN, newId, type AudioClipSpec, type AudioSpec } from './types'

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
export const fin = (v: number, def = 0) => (Number.isFinite(v) ? v : def)

/**
 * Forces a clip into its valid ranges. `audioLength` (s) is the clip's own audio length, when known:
 * then offset + duration never exceeds it. Returns a new object.
 */
export function clampClip(c: AudioClipSpec, audioLength?: number): AudioClipSpec {
  const known = audioLength !== undefined && Number.isFinite(audioLength)
  const len = known ? Math.max(audioLength!, 0) : Infinity
  let offset = clamp(fin(c.offset, 0), 0, known ? Math.max(len - MIN_CLIP_DURATION, 0) : MAX_CLIP_SECONDS * 4)
  let duration = clamp(fin(c.duration, MIN_CLIP_DURATION), MIN_CLIP_DURATION, MAX_CLIP_SECONDS)
  if (known && offset + duration > len) {
    duration = Math.max(len - offset, Math.min(MIN_CLIP_DURATION, len))
    // Audio shorter than the minimum: allow the whole of it.
    if (duration < MIN_CLIP_DURATION) offset = 0
  }
  return {
    ...c,
    start: clamp(fin(c.start, 0), MIN_CLIP_START, MAX_CLIP_START),
    offset,
    duration,
    gain: clamp(fin(c.gain, 1), 0, MAX_GAIN),
    fadeIn: clamp(fin(c.fadeIn, 0), 0, duration),
    fadeOut: clamp(fin(c.fadeOut, 0), 0, duration),
    muted: c.muted === true,
  }
}

/**
 * Splits a clip at timeline time `t` into two that sound exactly like the original. Returns null when `t`
 * is closer than MIN_CLIP_DURATION to either end, or falls inside the fade-in or fade-out (a half fade cannot be stored). The left part keeps the id; the right part gets `rightId`.
 * The fade-in stays on the left, the fade-out on the right.
 */
export function splitClip(c: AudioClipSpec, t: number, rightId: string): [AudioClipSpec, AudioClipSpec] | null {
  if (!Number.isFinite(t) || t < c.start + MIN_CLIP_DURATION || t > c.start + c.duration - MIN_CLIP_DURATION) return null
  const cut = t - c.start
  if (cut < c.fadeIn || cut > c.duration - c.fadeOut) return null
  const left: AudioClipSpec = { ...c, duration: cut, fadeIn: Math.min(c.fadeIn, cut), fadeOut: 0 }
  const right: AudioClipSpec = { ...c, id: rightId, start: t, offset: c.offset + cut, duration: c.duration - cut, fadeIn: 0, fadeOut: Math.min(c.fadeOut, c.duration - cut) }
  return [left, right]
}

/** A copy placed right after the original (or at `start`), with a new id. */
export function duplicateClip(c: AudioClipSpec, id: string, start?: number): AudioClipSpec {
  return clampClip({ ...c, id, start: start ?? c.start + c.duration })
}

export function uniqueClipId(taken: { has(id: string): boolean }): string {
  return newId('c', taken)
}

// ---------------------------------------------------------------- trimming the video moves the cuts of the sound

/** What a drag (or one step) of the video's trim handles starts from: where every clip begins and where the original's cut is. */
export interface TrimAnchors {
  clips: { id: string; start: number }[]
  from: number | null
  to: number | null
}
export function captureAnchors(spec: Pick<AudioSpec, 'clips' | 'original'>): TrimAnchors {
  return { clips: spec.clips.map((c) => ({ id: c.id, start: c.start })), from: spec.original.from, to: spec.original.to }
}

/** A clip's start after the video's first kept frame moved by `delta` s (later = positive): the clip stays on the same picture. */
export function shiftedStart(start: number, delta: number): number {
  return clamp(fin(start, 0) - fin(delta, 0), MIN_CLIP_START, MAX_CLIP_START)
}

/**
 * The original sound's cut after the kept range moved its start by `delta` and now lasts `duration`: both cuts stay on
 * the same picture, `from` is clamped to the start (a cut that fell off becomes null = whole), `to` to the end
 * (null when it reaches it). A cut pushed entirely out of the range leaves an empty window (silent), not a wrong one.
 */
export function shiftedCut(from: number | null, to: number | null, delta: number, duration: number): { from: number | null; to: number | null } {
  const dur = Math.max(0, fin(duration, 0))
  const d = fin(delta, 0)
  let f: number | null = from === null ? null : from - d
  let t: number | null = to === null ? null : to - d
  if (f !== null) f = f <= 1e-6 ? null : Math.min(f, dur)
  if (t !== null) t = t >= dur - 1e-6 ? null : Math.max(0, t)
  return { from: f, to: t }
}

// ---------------------------------------------------------------- a still picture with sound

/** A still picture that has sound is a clip of at least this long (s), however short the audio is. */
export const MIN_STILL_LENGTH = 1
/** ... and at most as long as the engine builds a mix for. */
export const MAX_STILL_LENGTH = MAX_MIX_SECONDS

/** A length made valid: finite, within [MIN_STILL_LENGTH, MAX_STILL_LENGTH], rounded to a millisecond. null for anything else. */
export function cleanStillLength(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null
  return Math.round(clamp(v, MIN_STILL_LENGTH, MAX_STILL_LENGTH) * 1000) / 1000
}

/** The end of the last audio clip (max of start + duration), 0 without clips. */
export function audioEnd(clips: readonly Pick<AudioClipSpec, 'start' | 'duration'>[]): number {
  let end = 0
  for (const c of clips) {
    const e = fin(c.start, 0) + fin(c.duration, 0)
    if (e > end) end = e
  }
  return end
}

/**
 * How long a still picture lasts. `manual` (seconds set by the user) wins, even without clips; otherwise the end of the
 * last clip, with a floor of MIN_STILL_LENGTH and the engine's cap. 0 = no clock: a plain still (no clips, no manual length).
 */
export function stillLength(clips: readonly Pick<AudioClipSpec, 'start' | 'duration'>[], manual: number | null | undefined): number {
  const m = cleanStillLength(manual)
  if (m !== null) return m
  if (clips.length === 0) return 0
  return cleanStillLength(audioEnd(clips)) ?? MIN_STILL_LENGTH
}

const AUDIO_ONLY_EXT = /\.(mp3|wav|ogg|oga|opus|m4a|aac|flac|weba)$/i
/** A file that is sound and nothing else (not a video, which would be opened as a picture source). */
export function isAudioFile(f: { name: string; type: string }): boolean {
  if (f.type.startsWith('audio/')) return true
  return !f.type.startsWith('image/') && !f.type.startsWith('video/') && AUDIO_ONLY_EXT.test(f.name)
}
