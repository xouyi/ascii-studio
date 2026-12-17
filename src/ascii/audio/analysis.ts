// Audio analysis: per-band energy envelopes and beat pulses, sampled on a fixed grid. Pure JS (own FFT).
import type { Band, Pcm } from './types'

/** Envelopes sampled at `rate` per second; value i is at time i / rate. All arrays hold `length` values in 0..1. */
export interface Envelopes {
  rate: number
  length: number
  bass: Float32Array
  mid: Float32Array
  treble: Float32Array
  level: Float32Array
  beat: Float32Array
  /**
   * Whole-track figures measured on the plain (non-adaptive) band envelopes: what "how bass-heavy / how dynamic is
   * this sound" means, which the contrast-recovered envelopes above no longer carry. Optional: absent on envelopes
   * that were not produced by `analyse` (suggestReactive then falls back to the arrays themselves).
   */
  stats?: EnvelopeStats
}

/** Means of the plain 0..1 band envelopes (dB scale, per-track 95th-percentile normalised), the spread of the plain level, the share of near-silent frames. */
export interface EnvelopeStats {
  bassMean: number
  midMean: number
  trebleMean: number
  levelMean: number
  levelStd: number
  quiet: number
}

export const ANALYSIS_RATE = 60

const N = 2048
export const FFT_SIZE = N
const HALF = N / 2
const DB_FLOOR = -60
const CURVE = 1.6
const SILENT_DB = -120 // marker for a frame with no energy at all (exact digital silence)

// Dynamic-range recovery (see recover()).
export const GATE_LO = -78 // dB: below this a band is inaudible and its envelope is exactly 0
export const GATE_HI = -60 // dB: above this the absolute-level gate is fully open
export const LOCAL_SECONDS = 2 // half-width of the moving-mean reference (4 s window)
export const ARC = 0.35 // share of the track-wide median in the reference: 0 = purely local (verse = chorus), 1 = purely global
const LOW_PCT = 0.15 // dB percentile mapped to 0
const HIGH_PCT = 0.95 // dB percentile mapped to 1
export const SUSTAIN_CURVE = 1.2
const MIN_USE = 0.5 // narrowest spread of the finished envelope (10th..97th percentile) that is still stretched to the full scale
export const TOP = 0.88 // where the 97th percentile of a band that uses the whole scale lands (the rare peaks above reach 1)
export const BASE = 0.1 // floor of a present band, so a steady tone reads "on, calm" rather than dead
export const BAND_SUSTAIN = 0.85
export const BAND_ATTACK = 0.6
export const LEVEL_SUSTAIN = 0.85
export const LEVEL_ATTACK = 0.3
export const PRESENCE_FULL = 35 // dB below the level's 95th percentile a band still counts as present ...
export const PRESENCE_NONE = 50 // ... and where it counts as absent
export const BEAT_DECAY = 0.2 // s, time constant of a beat pulse

// ---------------------------------------------------------------- FFT (lazy tables, radix-2, in place)
let tables: { cos: Float64Array; sin: Float64Array; rev: Uint16Array; hann: Float64Array } | null = null
function getTables() {
  if (tables) return tables
  const cos = new Float64Array(HALF)
  const sin = new Float64Array(HALF)
  for (let i = 0; i < HALF; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / N)
    sin[i] = -Math.sin((2 * Math.PI * i) / N)
  }
  const rev = new Uint16Array(N)
  const bits = Math.log2(N)
  for (let i = 0; i < N; i++) {
    let x = i
    let r = 0
    for (let b = 0; b < bits; b++) {
      r = (r << 1) | (x & 1)
      x >>= 1
    }
    rev[i] = r
  }
  // 4-term Blackman-Harris: sidelobes below -90 dB, so a loud bass note does not leak into the mid / treble bands.
  const hann = new Float64Array(N)
  for (let i = 0; i < N; i++) {
    const x = (2 * Math.PI * i) / N
    hann[i] = 0.35875 - 0.48829 * Math.cos(x) + 0.14128 * Math.cos(2 * x) - 0.01168 * Math.cos(3 * x)
  }
  tables = { cos, sin, rev, hann }
  return tables
}

/** In-place complex FFT of size N; input already in bit-reversed order is NOT assumed (re/im are permuted here). */
function fft(re: Float64Array, im: Float64Array): void {
  const { cos, sin, rev } = getTables()
  for (let i = 0; i < N; i++) {
    const j = rev[i]!
    if (j > i) {
      const tr = re[i]!
      re[i] = re[j]!
      re[j] = tr
      const ti = im[i]!
      im[i] = im[j]!
      im[j] = ti
    }
  }
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1
    const step = N / size
    for (let i = 0; i < N; i += size) {
      for (let j = 0, k = 0; j < half; j++, k += step) {
        const a = i + j
        const b = a + half
        const wr = cos[k]!
        const wi = sin[k]!
        const xr = re[b]! * wr - im[b]! * wi
        const xi = re[b]! * wi + im[b]! * wr
        re[b] = re[a]! - xr
        im[b] = im[a]! - xi
        re[a] = re[a]! + xr
        im[a] = im[a]! + xi
      }
    }
  }
}

// ---------------------------------------------------------------- helpers
function percentile(sorted: Float32Array, p: number): number {
  if (sorted.length === 0) return 0
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!
}

/** The plain band envelopes of the earlier design (dB -60..0 -> 0..1, scaled by the 95th percentile, curve 1.6), reduced to the whole-track numbers Auto uses. */
function plainStats(bassDb: Float32Array, midDb: Float32Array, trebleDb: Float32Array, levelDb: Float32Array): EnvelopeStats {
  const n = levelDb.length
  const mean = (src: Float32Array) => {
    const u = new Float32Array(n)
    for (let i = 0; i < n; i++) u[i] = unitOfDb(src[i]!)
    const hi = Math.max(percentile(Float32Array.from(u).sort(), 0.95), 0.5)
    let s = 0
    let s2 = 0
    let q = 0
    for (let i = 0; i < n; i++) {
      const v = Math.min(1, u[i]! / hi)
      const e = v > 0 ? Math.pow(v, CURVE) : 0
      s += e
      s2 += e * e
      if (e < 0.08) q++
    }
    return { m: n ? s / n : 0, sd: n ? Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2)) : 0, q: n ? q / n : 1 }
  }
  const l = mean(levelDb)
  return { bassMean: mean(bassDb).m, midMean: mean(midDb).m, trebleMean: mean(trebleDb).m, levelMean: l.m, levelStd: l.sd, quiet: l.q }
}

/** dB of a linear amplitude (1 = full-scale sine); SILENT_DB for none. */
export function toDb(amp: number): number {
  return amp > 1e-9 ? 20 * Math.log10(amp) : SILENT_DB
}
const unitOfDb = (db: number) => (db <= DB_FLOOR ? 0 : db >= 0 ? 1 : (db - DB_FLOOR) / -DB_FLOOR)

/**
 * How much a band's dB reading wanders from frame to frame by itself, measured on the track (lower-quartile absolute
 * change over 3 frames / 0.45, which ignores the slow structure of real music and reads only the noise-like jitter: a
 * narrow band of noise such as the bass one fluctuates by several dB, a tonal or a wide band hardly at all). The
 * narrowest range and the smallest attack that may fill the 0..1 scale follow it, so steady noise stays calm while a
 * compressed mix that moves by 3 dB in the highs still fills the range.
 */
interface Jitter {
  span: number // dB: a band that moves less than this between its low and high percentile never fills the range
  dead: number // dB: smaller rises are jitter, not attacks
  rise: number // dB: an attack this large (or the 98th percentile of the rises, if larger) counts as a full one
}
function jitterOf(d: Float32Array, db: Float32Array): Jitter {
  const n = d.length
  const diffs = new Float32Array(Math.max(0, n - 1))
  let k = 0
  for (let i = 3; i < n; i++) if (db[i]! > GATE_LO && db[i - 3]! > GATE_LO) diffs[k++] = Math.abs(d[i]! - d[i - 3]!)
  const sigma = k > 0 ? Math.min(4, percentile(diffs.subarray(0, k).sort(), 0.25) / 0.45) : 0
  return { span: Math.max(2.5, 6 * sigma), dead: Math.max(0.5, 2.2 * sigma), rise: Math.max(3, 5 * sigma) }
}

/**
 * Dynamic-range recovery for one band, from its per-frame dB values (smoothed [1 2 1] / 4 first). In plain words the
 * value says how far the band is above where it usually sits, so a kick or bass-note attack reads high and the sustained
 * bed between hits reads low, on loud and quiet, dense and sparse material alike.
 *   1. reference = 65 % moving mean of the dB over +-2 s + 35 % track median, so long loud stretches do not sit at 1 and
 *      quiet ones at 0, while the overall arc of the song (verse vs chorus) is still felt;
 *   2. r = dB - reference; the 15th percentile of r maps to 0 and its 95th to 1 (never narrower than 2.5 dB, nor than
 *      6 x the band's own measured jitter, so steady noise stays calm); sustained = that value ^ 1.2;
 *   3. attack = rise of the dB over the last 3 frames minus a jitter-sized dead band, relative to its 98th percentile (>= 3 dB);
 *   4. raw = 0.1 + 0.9 * (1 - (1 - 0.85 * sustained) * (1 - 0.6 * attack)); for `level` the weights are 0.85 / 0.3;
 *   5. the 10th..97th percentile of raw (never narrower than 0.5) is stretched to 0.1..0.88, peaks above reach 1.
 * Frames below -78 dB are exactly 0 (the gate fades in up to -60 dB, so silence stays 0), and a band 50 dB or more below
 * the loudest material is 0 (`presence`, fading in over 15 dB: a pad has no treble). O(n) apart from a few sorts. Returns
 * the envelope and the 95th percentile of the audible dB, which the caller uses as the loudness reference for `presence`.
 */
function recover(db: Float32Array, rate: number, sustainW: number, attackW: number, presenceRef: number | null): { env: Float32Array; p95: number } {
  const n = db.length
  const env = new Float32Array(n)
  const d = new Float32Array(n)
  let active = 0
  for (let i = 0; i < n; i++) if (db[i]! > GATE_LO) active++
  // [1 2 1] / 4 smoothing of the dB (60 ms), which takes the edge off the random flutter of narrow bands without touching attacks.
  for (let i = 0; i < n; i++) {
    const a = Math.max(GATE_LO, db[i > 0 ? i - 1 : i]!)
    const b = Math.max(GATE_LO, db[i]!)
    const c = Math.max(GATE_LO, db[i < n - 1 ? i + 1 : i]!)
    d[i] = (a + 2 * b + c) * 0.25
  }
  if (active === 0) return { env, p95: SILENT_DB }
  const act = new Float32Array(active)
  for (let i = 0, k = 0; i < n; i++) if (db[i]! > GATE_LO) act[k++] = db[i]!
  act.sort()
  const p95 = percentile(act, 0.95)
  const median = percentile(act, 0.5)
  let presence = 1
  if (presenceRef !== null) presence = Math.min(1, Math.max(0, (p95 - (presenceRef - PRESENCE_NONE)) / (PRESENCE_NONE - PRESENCE_FULL)))
  if (presence === 0) return { env, p95 }
  const jit = jitterOf(d, db)
  // Moving mean reference.
  const pre = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i]! + d[i]!
  const w = Math.max(1, Math.round(LOCAL_SECONDS * rate))
  const r = new Float32Array(n)
  const rise = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - w)
    const b = Math.min(n, i + w + 1)
    const local = (pre[b]! - pre[a]!) / (b - a)
    r[i] = d[i]! - ((1 - ARC) * local + ARC * median)
    if (i > 0) {
      let lo = d[i - 1]!
      if (i > 1 && d[i - 2]! < lo) lo = d[i - 2]!
      if (i > 2 && d[i - 3]! < lo) lo = d[i - 3]!
      const up = d[i]! - lo - jit.dead
      rise[i] = up > 0 ? up : 0
    }
  }
  const rs = new Float32Array(active)
  const ss = new Float32Array(active)
  for (let i = 0, k = 0; i < n; i++) if (db[i]! > GATE_LO) {
    rs[k] = r[i]!
    ss[k++] = rise[i]!
  }
  rs.sort()
  ss.sort()
  const lo = percentile(rs, LOW_PCT)
  const span = Math.max(percentile(rs, HIGH_PCT) - lo, jit.span)
  const rmax = Math.max(percentile(ss, 0.98), jit.rise)
  for (let i = 0; i < n; i++) {
    if (db[i]! <= GATE_LO) continue
    const u = Math.min(1, Math.max(0, (r[i]! - lo) / span))
    const sus = sustainW * Math.pow(u, SUSTAIN_CURVE)
    const att = attackW * Math.min(1, rise[i]! / rmax)
    env[i] = BASE + (1 - BASE) * (1 - (1 - sus) * (1 - att))
  }
  // Last stage: stretch what the band actually uses (10th..97th percentile of the result, never narrower than MIN_USE)
  // over BASE..1, so a band that moves only a little in absolute terms still uses the scale, steady sound does not.
  const es = new Float32Array(active)
  for (let i = 0, k = 0; i < n; i++) if (db[i]! > GATE_LO) es[k++] = env[i]!
  es.sort()
  const elo = percentile(es, 0.1)
  const espan = Math.max(percentile(es, 0.97) - elo, MIN_USE)
  for (let i = 0; i < n; i++) {
    const gate = Math.min(1, Math.max(0, (db[i]! - GATE_LO) / (GATE_HI - GATE_LO)))
    env[i] = gate === 0 ? 0 : gate * presence * Math.min(1, BASE + (TOP - BASE) * Math.max(0, (env[i]! - elo) / espan))
  }
  return { env, p95 }
}

/** Resumable analysis: call `run(maxFrames)` until it returns true, then `result()`. */
export interface Analyser {
  /** Frames processed so far / total. */
  readonly done: number
  readonly total: number
  run(maxFrames: number): boolean
  result(): Envelopes
}

/** FFT bin edges (inclusive) of the bass / mid / treble bands and of the beat-flux range, for an N-point FFT at `sampleRate`. */
export function bandEdges(sampleRate: number) {
  const binHz = sampleRate / N
  const bin = (hz: number) => Math.max(1, Math.min(HALF - 1, Math.round(hz / binHz)))
  const bassLo = bin(20)
  const bassHi = Math.max(bassLo, bin(150) - 1)
  const midLo = bassHi + 1
  const midHi = Math.max(midLo, bin(2000) - 1)
  const trebLo = bin(2000)
  const trebHi = Math.max(trebLo, Math.min(HALF - 1, bin(12000)))
  const fluxLo = bin(30)
  const fluxHi = Math.max(fluxLo, bin(400))
  return { bassLo, bassHi, midLo, midHi, trebLo, trebHi, fluxLo, fluxHi }
}

export function createAnalyser(pcm: Pcm, rate = ANALYSIS_RATE): Analyser {
  const sr = pcm.sampleRate
  const len = pcm.channels[0]?.length ?? 0
  const total = len === 0 ? 0 : Math.max(1, Math.ceil((len / sr) * rate))
  const chL = pcm.channels[0] ?? new Float32Array(0)
  const chR = pcm.channels[1]
  const { bassLo, bassHi, midLo, midHi, trebLo, trebHi, fluxLo, fluxHi } = bandEdges(sr)

  const bass = new Float32Array(total)
  const mid = new Float32Array(total)
  const treble = new Float32Array(total)
  const level = new Float32Array(total)
  const flux = new Float32Array(total)
  const prevLog = new Float64Array(fluxHi + 1)
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  const p1 = new Float64Array(HALF)
  const p2 = new Float64Array(HALF)
  const { hann } = getTables()
  let sumW = 0
  let sumW2 = 0
  for (let j = 0; j < N; j++) {
    sumW += hann[j]!
    sumW2 += hann[j]! * hann[j]!
  }
  const ampScale = 2 / sumW // peak-bin magnitude of a sine of amplitude A is A * sumW / 2
  const bandNorm = Math.sqrt(4 / (N * sumW2)) // Parseval: band power of a sine of amplitude A is N * A^2 * sumW2 / 4
  let frame = 0

  /** Fills one windowed frame (centred at frame/rate) into `dst` and returns its RMS. */
  function load(f: number, dst: Float64Array): number {
    const start = Math.round((f * sr) / rate) - HALF
    let sq = 0
    let cnt = 0
    for (let j = 0; j < N; j++) {
      const p = start + j
      let x = 0
      if (p >= 0 && p < len) {
        x = chR ? (chL[p]! + chR[p]!) * 0.5 : chL[p]!
        sq += x * x
        cnt++
      }
      dst[j] = x * hann[j]!
    }
    return cnt ? Math.sqrt(sq / N) : 0
  }

  function consume(f: number, pw: Float64Array, rms: number): void {
    let b = 0
    let m = 0
    let t = 0
    for (let k = bassLo; k <= bassHi; k++) b += pw[k]!
    for (let k = midLo; k <= midHi; k++) m += pw[k]!
    for (let k = trebLo; k <= trebHi; k++) t += pw[k]!
    bass[f] = toDb(Math.sqrt(b) * bandNorm)
    mid[f] = toDb(Math.sqrt(m) * bandNorm)
    treble[f] = toDb(Math.sqrt(t) * bandNorm)
    level[f] = toDb(rms * Math.SQRT2)
    let fl = 0
    for (let k = fluxLo; k <= fluxHi; k++) {
      const v = Math.log1p(Math.sqrt(pw[k]!) * ampScale * 200)
      const d = v - prevLog[k]!
      if (d > 0 && f > 0) fl += d
      prevLog[k] = v
    }
    flux[f] = fl
  }

  return {
    get done() {
      return frame
    },
    total,
    run(maxFrames: number): boolean {
      const end = Math.min(total, frame + Math.max(2, maxFrames))
      // Two real frames per complex FFT: frame A in the real part, frame B in the imaginary part.
      while (frame < end) {
        const a = frame
        const b = frame + 1
        const rmsA = load(a, re)
        const hasB = b < total
        const rmsB = hasB ? load(b, im) : (im.fill(0), 0)
        fft(re, im)
        for (let k = 1; k < HALF; k++) {
          const rk = re[k]!
          const ik = im[k]!
          const rn = re[N - k]!
          const inn = im[N - k]!
          const ar = (rk + rn) * 0.5
          const ai = (ik - inn) * 0.5
          const br = (ik + inn) * 0.5
          const bi = (rn - rk) * 0.5
          p1[k] = ar * ar + ai * ai
          p2[k] = br * br + bi * bi
        }
        consume(a, p1, rmsA)
        if (hasB) consume(b, p2, rmsB)
        frame += 2
      }
      if (frame > total) frame = total
      return frame >= total
    },
    result(): Envelopes {
      const stats = plainStats(bass, mid, treble, level)
      const lv = recover(level, rate, LEVEL_SUSTAIN, LEVEL_ATTACK, null)
      const ref = lv.p95
      return {
        rate,
        length: total,
        bass: recover(bass, rate, BAND_SUSTAIN, BAND_ATTACK, ref).env,
        mid: recover(mid, rate, BAND_SUSTAIN, BAND_ATTACK, ref).env,
        treble: recover(treble, rate, BAND_SUSTAIN, BAND_ATTACK, ref).env,
        level: lv.env,
        beat: detectBeats(flux, rate),
        stats,
      }
    },
  }
}

/**
 * Onsets on the (bass / low-mid) flux with an adaptive threshold, as instant-attack, exponentially decaying pulses.
 * A frame is an onset when it is the local maximum and exceeds both mean + 1.8 sigma and 2.4 times the mean of the flux
 * over +-0.4 s. The window is short so a dense mix (fast tempo, several kicks inside it) does not raise its own
 * threshold; the ratio test keeps steady noise and pads, whose flux wanders only about +-2x around its mean, from
 * producing onsets.
 */
function detectBeats(flux: Float32Array, rate: number): Float32Array {
  const n = flux.length
  const beat = new Float32Array(n)
  if (n === 0) return beat
  const sorted = Float32Array.from(flux).sort()
  const ref = percentile(sorted, 0.99)
  if (ref < 0.5) return beat // practically no low-frequency movement
  // Prefix sums for a running mean / deviation over about +-0.4 s.
  const w = Math.max(3, Math.round(rate * 0.4))
  const s1 = new Float64Array(n + 1)
  const s2 = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) {
    s1[i + 1] = s1[i]! + flux[i]!
    s2[i + 1] = s2[i]! + flux[i]! * flux[i]!
  }
  const minGap = Math.max(2, Math.round(rate * 0.1))
  const peakR = Math.max(1, Math.round(rate * 0.05))
  const decay = Math.exp(-1 / (rate * BEAT_DECAY))
  let lastOnset = -1e9
  const onsets: number[] = []
  for (let i = 0; i < n; i++) {
    const v = flux[i]!
    if (v < ref * 0.2) continue
    const a = Math.max(0, i - w)
    const b = Math.min(n, i + w + 1)
    const cnt = b - a
    const mean = (s1[b]! - s1[a]!) / cnt
    const varr = Math.max(0, (s2[b]! - s2[a]!) / cnt - mean * mean)
    if (v <= mean + 1.8 * Math.sqrt(varr) || v < mean * 2.4) continue
    let isMax = true
    for (let j = Math.max(0, i - peakR); j <= Math.min(n - 1, i + peakR); j++) {
      if (flux[j]! > v || (flux[j]! === v && j < i)) {
        isMax = false
        break
      }
    }
    if (!isMax || i - lastOnset < minGap) continue
    lastOnset = i
    onsets.push(i)
  }
  let k = 0
  let cur = 0
  for (let i = 0; i < n; i++) {
    cur *= decay
    while (k < onsets.length && onsets[k]! <= i) {
      if (onsets[k] === i) {
        const amp = Math.min(1, 0.6 + 0.4 * (flux[i]! / ref))
        if (amp > cur) cur = amp
      }
      k++
    }
    beat[i] = cur < 1e-4 ? 0 : cur
  }
  return beat
}

/**
 * Onset times (s) of the beat pulses: frames where `beat` jumps up. detectBeats only ever raises the pulse at an onset
 * (otherwise it decays), and an onset's amplitude is at least 0.6, so any rise above a small threshold is an onset.
 * Index 0 counts against a previous value of 0. An onset right after a stronger one may not raise the pulse and is lost.
 */
export function beatTimes(env: Envelopes): number[] {
  const out: number[] = []
  const b = env.beat
  let prev = 0
  for (let i = 0; i < env.length && i < b.length; i++) {
    const v = b[i]!
    if (v - prev > 0.05) out.push(i / env.rate)
    prev = v
  }
  return out
}

/** Envelopes of the whole of `pcm`: 20 ms-spaced (rate 60) frames of 43 ms (2048 samples at 48 kHz), 5 minutes of stereo in about a second; yields to the event loop about every `sliceMs`; `isCancelled()` aborts it (resolves null). */
export async function analyseAsync(pcm: Pcm, rate = ANALYSIS_RATE, isCancelled: () => boolean = () => false, sliceMs = 24): Promise<Envelopes | null> {
  const a = createAnalyser(pcm, rate)
  for (;;) {
    const t0 = performance.now()
    let finished = false
    while (performance.now() - t0 < sliceMs) {
      finished = a.run(64)
      if (finished) break
    }
    if (isCancelled()) return null
    if (finished) return a.result()
    await new Promise<void>((r) => setTimeout(r, 0))
  }
}

/** The value of `band` at time `t` (s): linear interpolation between frames, clamped to the ends, O(1). 0 when empty. */
export function envelopeAt(env: Envelopes, band: Band, t: number): number {
  const n = env.length
  if (n === 0) return 0
  const a = env[band]
  let p = t * env.rate
  if (!(p > 0)) return a[0]!
  if (p >= n - 1) return a[n - 1]!
  const i = Math.floor(p)
  p -= i
  return a[i]! + (a[i + 1]! - a[i]!) * p
}
