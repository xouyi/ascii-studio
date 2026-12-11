// Mixing and PCM helpers. Pure: no DOM, no Web Audio.
import { ENGINE_RATE, MAX_MIX_SECONDS, originalWindow, type AudioClipSpec, type AudioSpec, type Pcm } from './types'

/** Samples per channel (0 for an empty Pcm). */
export function pcmLength(pcm: Pcm): number {
  return pcm.channels[0]?.length ?? 0
}
/** Length in seconds. */
export function pcmDuration(pcm: Pcm): number {
  return pcm.sampleRate > 0 ? pcmLength(pcm) / pcm.sampleRate : 0
}
/** End of a clip on the timeline (s): start + duration. */
export function clipEnd(clip: AudioClipSpec): number {
  return clip.start + clip.duration
}

/** Digital silence, stereo by default. */
export function silence(duration: number, sampleRate = ENGINE_RATE, channels = 2): Pcm {
  const n = Math.max(0, Math.round((Number.isFinite(duration) ? duration : 0) * sampleRate))
  return { sampleRate, channels: Array.from({ length: channels }, () => new Float32Array(n)) }
}

/** The part of `pcm` between `from` and `to` seconds (clamped). Copies the samples. */
export function slicePcm(pcm: Pcm, from: number, to: number): Pcm {
  const n = pcmLength(pcm)
  const a = Math.min(n, Math.max(0, Math.round(from * pcm.sampleRate)))
  const b = Math.min(n, Math.max(a, Math.round(to * pcm.sampleRate)))
  return { sampleRate: pcm.sampleRate, channels: pcm.channels.map((c) => c.slice(a, b)) }
}

/**
 * The part of `pcm` between `from` and `to` seconds as VIEWS on the same samples (no copy, so it costs nothing per call and
 * is safe to repeat while a trim handle is dragged). Null when the range is empty; `pcm` itself when it covers everything.
 */
export function viewPcm(pcm: Pcm, from: number, to: number): Pcm | null {
  const n = pcmLength(pcm)
  const a = Math.min(n, Math.max(0, Math.round(from * pcm.sampleRate)))
  const b = Math.min(n, Math.max(a, Math.round(to * pcm.sampleRate)))
  if (b <= a) return null
  if (a === 0 && b === n) return pcm
  return { sampleRate: pcm.sampleRate, channels: pcm.channels.map((c) => c.subarray(a, b)) }
}

/** Always 2 channels; a mono source is centred by duplicating it (the two arrays are the same object: do not write to them). */
export function toStereo(pcm: Pcm): Pcm {
  const l = pcm.channels[0] ?? new Float32Array(0)
  return { sampleRate: pcm.sampleRate, channels: [l, pcm.channels[1] ?? l] }
}

/** Average of the channels (a new array for stereo; the source array itself for mono). */
export function toMono(pcm: Pcm): Float32Array {
  const l = pcm.channels[0] ?? new Float32Array(0)
  const r = pcm.channels[1]
  if (!r) return l
  const out = new Float32Array(l.length)
  for (let i = 0; i < out.length; i++) out[i] = (l[i]! + r[i]!) * 0.5
  return out
}

/** Linear-interpolation resampler (no anti-alias filter; decoded audio is already at the engine rate, so this is a fallback). */
export function resample(pcm: Pcm, sampleRate: number): Pcm {
  if (pcm.sampleRate === sampleRate) return pcm
  const n = pcmLength(pcm)
  const ratio = pcm.sampleRate / sampleRate
  const outN = Math.floor(n / ratio)
  return {
    sampleRate,
    channels: pcm.channels.map((c) => {
      const out = new Float32Array(outN)
      for (let i = 0; i < outN; i++) {
        const p = i * ratio
        const i0 = Math.floor(p)
        const f = p - i0
        const a = c[i0]!
        out[i] = a + ((c[i0 + 1] ?? a) - a) * f
      }
      return out
    }),
  }
}

/**
 * Peak envelope for drawing: for each of `buckets` equal slices of [from, to] seconds, the minimum and maximum
 * sample over all channels, interleaved: [min0, max0, min1, max1, ...] (length buckets * 2, values -1..1).
 * Buckets beyond the audio are 0, 0. Reads each sample once, so a multi-minute track takes tens of milliseconds.
 */
export function waveformPeaks(pcm: Pcm, buckets: number, from = 0, to = pcmDuration(pcm)): Float32Array {
  const nb = Math.max(1, Math.floor(buckets))
  const out = new Float32Array(nb * 2)
  const len = pcmLength(pcm)
  if (len === 0 || !(to > from)) return out
  const a = from * pcm.sampleRate
  const span = (to - from) * pcm.sampleRate
  for (let b = 0; b < nb; b++) {
    const s0 = Math.max(0, Math.floor(a + (span * b) / nb))
    const s1 = Math.min(len, Math.max(s0 + 1, Math.ceil(a + (span * (b + 1)) / nb)))
    if (s0 >= len) break
    let mn = 1
    let mx = -1
    for (const ch of pcm.channels) {
      for (let i = s0; i < s1; i++) {
        const v = ch[i]!
        if (v < mn) mn = v
        if (v > mx) mx = v
      }
    }
    out[b * 2] = mn > mx ? 0 : mn
    out[b * 2 + 1] = mn > mx ? 0 : mx
  }
  return out
}

/**
 * True when the spec plus the available audio would make any sound. The video's own sound counts when its cut leaves
 * something; with `duration` (the timeline length) given, a clip counts only when it overlaps [0, duration).
 */
export function hasAudibleSource(spec: AudioSpec, original: Pcm | null, clips: ReadonlyMap<string, Pcm>, duration?: number): boolean {
  if (spec.masterGain <= 0) return false
  if (original && pcmLength(original) > 0 && !spec.original.muted && spec.original.gain > 0) {
    const w = originalWindow(spec.original, pcmDuration(original))
    if (w.to - w.from > 1e-6 && (duration === undefined || w.from < duration)) return true
  }
  return spec.clips.some(
    (c) =>
      !c.muted && c.gain > 0 && c.duration > 0 && clips.has(c.id) && pcmLength(clips.get(c.id)!) > 0 && (duration === undefined || (c.start + c.duration > 0 && c.start < duration)),
  )
}

const KNEE = 0.9
/** Transparent below 0.9, smoothly squeezed towards (never reaching) 1 above it; NaN becomes 0. */
export function softLimit(x: number): number {
  if (x !== x) return 0
  const a = x < 0 ? -x : x
  if (a <= KNEE) return x
  const y = KNEE + (1 - KNEE) * Math.tanh((a - KNEE) / (1 - KNEE))
  return x < 0 ? -y : y
}

/**
 * Adds `src` into the stereo accumulators `l`/`r`: placed at `startSec`, reading from `offsetSec`, for `durSec`,
 * with `gain` and linear fades, cut to the accumulators' length. Mono is centred.
 */
function addSource(l: Float32Array, r: Float32Array, rate: number, src: Pcm, startSec: number, offsetSec: number, durSec: number, gain: number, fadeIn: number, fadeOut: number): void {
  const n = l.length
  const s0 = Math.round(startSec * rate)
  const count = Math.round(durSec * rate)
  const srcL = src.channels[0]!
  const srcR = src.channels[1] ?? srcL
  const sLen = srcL.length
  const same = src.sampleRate === rate
  const ratio = src.sampleRate / rate
  const o0 = Math.round(offsetSec * src.sampleRate)
  const first = Math.max(0, -s0)
  const last = Math.min(count, n - s0)
  for (let k = first; k < last; k++) {
    let a: number
    let b: number
    if (same) {
      const p = o0 + k
      if (p >= sLen) break
      a = srcL[p]!
      b = srcR[p]!
    } else {
      const p = o0 + k * ratio
      const i0 = Math.floor(p)
      if (i0 >= sLen) break
      const f = p - i0
      const j = Math.min(i0 + 1, sLen - 1)
      a = srcL[i0]! + (srcL[j]! - srcL[i0]!) * f
      b = srcR[i0]! + (srcR[j]! - srcR[i0]!) * f
    }
    let g = gain
    const tl = k / rate
    if (fadeIn > 0 && tl < fadeIn) g *= tl / fadeIn
    const rem = (count - k) / rate
    if (fadeOut > 0 && rem < fadeOut) g *= rem / fadeOut
    const i = s0 + k
    l[i] = l[i]! + a * g
    r[i] = r[i]! + b * g
  }
}

/**
 * Stereo mix of the video's own sound (between its cuts, unless muted) and every unmuted clip, for [0, duration) seconds.
 * `clips` maps clip id to its decoded audio (clips without audio are skipped). Gains, linear fades, master gain,
 * then a soft limiter, so the result never leaves -1..1 and never contains NaN. Always returns a stereo Pcm of
 * round(duration * sampleRate) samples (silence when nothing is audible). `duration` is capped at MAX_MIX_SECONDS.
 */
export function mixdown(spec: AudioSpec, original: Pcm | null, clips: ReadonlyMap<string, Pcm>, duration: number, sampleRate = ENGINE_RATE): Pcm {
  const dur = Math.min(MAX_MIX_SECONDS, Math.max(0, Number.isFinite(duration) ? duration : 0))
  const n = Math.round(dur * sampleRate)
  const l = new Float32Array(n)
  const r = new Float32Array(n)
  if (n > 0 && hasAudibleSource(spec, original, clips, dur)) {
    if (original && !spec.original.muted && spec.original.gain > 0) {
      // The video's own sound is in step with the picture: it plays from `from` to `to`, read from the same position.
      const o = spec.original
      const w = originalWindow(o, pcmDuration(original))
      const len = w.to - w.from
      if (len > 1e-6) addSource(l, r, sampleRate, original, w.from, w.from, len, o.gain, Math.min(o.fadeIn, len), Math.min(o.fadeOut, len))
    }
    for (const c of spec.clips) {
      const pcm = clips.get(c.id)
      if (!pcm || c.muted || c.gain <= 0 || pcmLength(pcm) === 0) continue
      const dur2 = Math.min(c.duration, Math.max(0, pcmDuration(pcm) - c.offset))
      addSource(l, r, sampleRate, pcm, c.start, c.offset, dur2, c.gain, Math.min(c.fadeIn, c.duration), Math.min(c.fadeOut, c.duration))
    }
    const m = spec.masterGain
    for (let i = 0; i < n; i++) {
      l[i] = softLimit(l[i]! * m)
      r[i] = softLimit(r[i]! * m)
    }
  }
  return { sampleRate, channels: [l, r] }
}
