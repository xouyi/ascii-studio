// Live analysis of the microphone: the same 0..1 meaning as the precomputed envelopes, from running estimates instead of whole-track statistics.
// The per-frame maths are pure functions of spectra and state (testable without a microphone); only createLiveAnalyser touches Web Audio.
import { ANALYSIS_RATE, ARC, BAND_ATTACK, BAND_SUSTAIN, BASE, BEAT_DECAY, FFT_SIZE, GATE_HI, GATE_LO, LEVEL_ATTACK, LEVEL_SUSTAIN, LOCAL_SECONDS, PRESENCE_FULL, PRESENCE_NONE, SUSTAIN_CURVE, bandEdges, toDb, type Envelopes } from './analysis'
import { REACTIVE_PRESETS, presetRules, sensitivityExponent } from './reactive'
import { sanitizeFx, type FxSettings } from '../regions'

export interface LiveValues {
  bass: number
  mid: number
  treble: number
  level: number
  beat: number
}

export const LIVE_FX_KEY = 'ascii-studio:live-fx:v1'
const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const ema = (dt: number, tau: number) => 1 - Math.exp(-dt / tau)

// ---------------------------------------------------------------- bands
const FAST_TAU = LOCAL_SECONDS * 1.5 // s: running stand-in for the +-2 s moving mean
const SLOW_TAU = 20 // s: running stand-in for the track median
const SPREAD_TAU = 10 // s: how long the spread of "above its own level" is remembered
const MIN_SIGMA = 1 // dB: floor of the spread (offline: no span narrower than 2.5 dB), so a steady tone or silence never divides by ~0
const DEAD = 0.5 // dB: rises smaller than this are jitter
const MIN_RISE = 3 // dB: an attack this large counts as a full one

export interface BandState {
  fast: number
  slow: number
  spread2: number
  hist: number[]
  seeded: boolean
}
export const newBand = (): BandState => ({ fast: 0, slow: 0, spread2: 0, hist: [], seeded: false })

/**
 * One frame of one band: `db` is its level (as toDb gives for the offline path), `dt` the time since the last frame.
 * Offline maths with running estimates: the reference is the mix of a fast average and a slow one (65 / 35 %), the distance
 * above it is mapped by the running spread (about the 15th..95th percentile of a normal spread) to 0..1, the attack is the
 * rise over the last 3 frames, and both weigh in exactly like recover() (sustain 0.85 / attack 0.6, level 0.85 / 0.3).
 * Frames under the gate return 0 and are not learned from. `presence` (0..1) scales the result for a band far below the level.
 */
export function stepBand(st: BandState, db: number, dt: number, sustainW = BAND_SUSTAIN, attackW = BAND_ATTACK, presence = 1): number {
  if (!(db > GATE_LO)) return 0
  const d = db
  if (!st.seeded) {
    st.fast = st.slow = d
    st.seeded = true
  }
  const r = d - ((1 - ARC) * st.fast + ARC * st.slow)
  const sigma = Math.max(MIN_SIGMA, Math.sqrt(st.spread2))
  const u = clamp01((r + 1.04 * sigma) / (2.68 * sigma))
  let lo = d
  for (const h of st.hist) if (h < lo) lo = h
  const rise = st.hist.length ? Math.max(0, d - lo - DEAD) : 0
  const att = attackW * Math.min(1, rise / Math.max(MIN_RISE, 3 * sigma))
  const sus = sustainW * Math.pow(u, SUSTAIN_CURVE)
  const env = BASE + (1 - BASE) * (1 - (1 - sus) * (1 - att))
  const gate = clamp01((db - GATE_LO) / (GATE_HI - GATE_LO))
  st.fast += (d - st.fast) * ema(dt, FAST_TAU)
  st.slow += (d - st.slow) * ema(dt, SLOW_TAU)
  st.spread2 += (r * r - st.spread2) * ema(dt, SPREAD_TAU)
  st.hist.push(d)
  if (st.hist.length > 3) st.hist.shift()
  return gate * presence * Math.min(1, env)
}

// ---------------------------------------------------------------- beat
const FLUX_MIN = 1 // below this the low end is not moving enough to call anything a beat
const REFRACTORY = 0.15 // s between two beats

export interface BeatState {
  mean: number
  var: number
  ref: number
  pulse: number
  last: number
  seeded: boolean
}
export const newBeat = (): BeatState => ({ mean: 0, var: 0, ref: 0, pulse: 0, last: -1e9, seeded: false })

/**
 * One frame of the beat pulse from the low-band flux (sum of the rises of the log spectrum, as offline). An onset is a
 * flux above mean + 1.8 sigma AND 2.4 times the running mean (0.4 s), at least FLUX_MIN, and REFRACTORY after the last one;
 * the pulse jumps to 0.6..1 and decays with BEAT_DECAY, like detectBeats' pulses.
 */
export function stepBeat(st: BeatState, flux: number, now: number, dt: number): number {
  st.pulse *= Math.exp(-dt / BEAT_DECAY)
  if (!st.seeded) {
    st.mean = flux
    st.seeded = true
  }
  st.ref = Math.max(flux, st.ref * Math.exp(-dt / 10))
  if (flux >= FLUX_MIN && flux > st.mean + 1.8 * Math.sqrt(st.var) && flux >= 2.4 * st.mean && now - st.last >= REFRACTORY) {
    st.last = now
    st.pulse = Math.max(st.pulse, Math.min(1, 0.6 + 0.4 * (flux / st.ref)))
  }
  const a = ema(dt, 0.4)
  const diff = flux - st.mean
  st.mean += a * diff
  st.var = (1 - a) * (st.var + a * diff * diff)
  return st.pulse < 1e-4 ? 0 : st.pulse
}

// ---------------------------------------------------------------- engine
// AnalyserNode (Blackman window, X = FFT / N) to the offline scale: band amplitude = sqrt(sum |X|^2) / sqrt(sum w^2 / (4 N)).
const BAND_NORM = 2 / Math.sqrt(0.3046)
const PEAK_NORM = 2 / 0.42 // peak-bin amplitude of a sine of amplitude A is 0.42 * A / 2

/** The values of one frame from the AnalyserNode's spectrum (`freqDb`, dB per bin, FFT_SIZE / 2 bins) and the RMS of its time signal. */
export function createLiveEngine(sampleRate: number) {
  const e = bandEdges(sampleRate)
  const bass = newBand()
  const mid = newBand()
  const treble = newBand()
  const level = newBand()
  const beat = newBeat()
  const prevLog = new Float64Array(e.fluxHi + 1)
  let primed = false
  const power = (db: ArrayLike<number>, lo: number, hi: number) => {
    let p = 0
    for (let k = lo; k <= hi; k++) p += Math.pow(10, db[k]! / 10)
    return p
  }
  return {
    process(freqDb: ArrayLike<number>, rms: number, now: number, dt: number): LiveValues {
      const presence = (b: BandState) =>
        level.seeded && b.seeded ? clamp01((b.slow - (level.slow - PRESENCE_NONE)) / (PRESENCE_NONE - PRESENCE_FULL)) : 1
      const dbOf = (lo: number, hi: number) => toDb(Math.sqrt(power(freqDb, lo, hi)) * BAND_NORM)
      let fl = 0
      for (let k = e.fluxLo; k <= e.fluxHi; k++) {
        const v = Math.log1p(Math.pow(10, freqDb[k]! / 20) * PEAK_NORM * 200)
        if (primed && v > prevLog[k]!) fl += v - prevLog[k]!
        prevLog[k] = v
      }
      primed = true
      const out: LiveValues = {
        bass: stepBand(bass, dbOf(e.bassLo, e.bassHi), dt, BAND_SUSTAIN, BAND_ATTACK, presence(bass)),
        mid: stepBand(mid, dbOf(e.midLo, e.midHi), dt, BAND_SUSTAIN, BAND_ATTACK, presence(mid)),
        treble: stepBand(treble, dbOf(e.trebLo, e.trebHi), dt, BAND_SUSTAIN, BAND_ATTACK, presence(treble)),
        level: 0,
        beat: stepBeat(beat, fl, now, dt),
      }
      out.level = stepBand(level, toDb(rms * Math.SQRT2), dt, LEVEL_SUSTAIN, LEVEL_ATTACK)
      return out
    },
  }
}

// ---------------------------------------------------------------- shaping (sensitivity / smoothing) as shapeEnvelopes does, frame by frame
/** A follower per band: the contrast curve x^e of `sensitivity`, then attack / release times from `smoothing`, with the same formulas as shapeEnvelopes but a real `dt`. */
export function createLiveShaper() {
  const y: LiveValues = { bass: 0, mid: 0, treble: 0, level: 0, beat: 0 }
  return (v: LiveValues, spec: { sensitivity: number; smoothing: number }, dt: number): LiveValues => {
    const e = sensitivityExponent(spec.sensitivity)
    const s = clamp01(spec.smoothing / 100)
    const atk = s === 0 ? 1 : 1 - Math.exp(-dt / (s * 0.05))
    const rel = s === 0 ? 1 : 1 - Math.exp(-dt / (0.02 + 0.08 * s + 0.45 * s * s))
    const beatPow = 1 + Math.max(0, (0.3 - s) / 0.3)
    const beatRel = s <= 0.5 ? 1 : 1 - Math.exp(-dt / ((s - 0.5) * 0.4))
    for (const k of ['bass', 'mid', 'treble', 'level', 'beat'] as const) {
      let x = v[k]
      if (x > 0) {
        if (e !== 1) x = Math.pow(x, e)
        if (k === 'beat' && beatPow !== 1) x = Math.pow(x, beatPow)
      }
      y[k] += (x - y[k]) * (x > y[k] ? atk : k === 'beat' ? beatRel : rel)
    }
    return { ...y }
  }
}

/** One frame as a one-value `Envelopes`: envelopeAt returns it for any time, so modulateLayers and the meters read it unchanged. */
export function liveEnvelopes(v: LiveValues): Envelopes {
  const one = (x: number) => Float32Array.of(x)
  return { rate: ANALYSIS_RATE, length: 1, bass: one(v.bass), mid: one(v.mid), treble: one(v.treble), level: one(v.level), beat: one(v.beat) }
}

// ---------------------------------------------------------------- the microphone
export interface LiveAnalyser {
  /** Asks for the microphone; rejects with a plain Error. `onEnded` is called when the device goes away later. */
  start(onEnded?: () => void): Promise<void>
  /** Values for the time `now` (s, any clock that only grows); zeros before start. */
  read(now: number): LiveValues
  stop(): void
}

export function createLiveAnalyser(): LiveAnalyser {
  let ctx: AudioContext | null = null
  let stream: MediaStream | null = null
  let analyser: AnalyserNode | null = null
  let engine: ReturnType<typeof createLiveEngine> | null = null
  let freq = new Float32Array(0)
  let time = new Float32Array(0)
  let last = -1
  let stopped = false
  const zero: LiveValues = { bass: 0, mid: 0, treble: 0, level: 0, beat: 0 }
  const release = () => {
    stream?.getTracks().forEach((t) => t.stop())
    stream = null
    if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => {})
    ctx = null
    analyser = null
    engine = null
  }
  return {
    async start(onEnded) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
        if (stopped) {
          s.getTracks().forEach((t) => t.stop())
          throw new Error('stopped')
        }
        stream = s
        ctx = new AudioContext()
        analyser = ctx.createAnalyser()
        analyser.fftSize = FFT_SIZE
        analyser.smoothingTimeConstant = 0
        ctx.createMediaStreamSource(s).connect(analyser) // never connected to the destination: no feedback
        await ctx.resume()
        freq = new Float32Array(analyser.frequencyBinCount)
        time = new Float32Array(analyser.fftSize)
        engine = createLiveEngine(ctx.sampleRate)
        if (onEnded) s.getAudioTracks().forEach((t) => t.addEventListener('ended', onEnded))
      } catch {
        release()
        throw new Error('The microphone is not available.')
      }
    },
    read(now) {
      if (!analyser || !engine) return zero
      const dt = last < 0 ? 1 / 60 : Math.min(0.1, Math.max(0.001, now - last))
      last = now
      analyser.getFloatFrequencyData(freq)
      analyser.getFloatTimeDomainData(time)
      let sq = 0
      for (let i = 0; i < time.length; i++) sq += time[i]! * time[i]!
      return engine.process(freq, Math.sqrt(sq / time.length), now, dt)
    },
    stop() {
      stopped = true
      release()
    },
  }
}

// ---------------------------------------------------------------- the stored settings
/** The gentle default of Live mode: the rules of the Bass glow preset (no flashes). */
export function defaultLiveFx(): FxSettings {
  const p = REACTIVE_PRESETS.find((x) => x.id === 'bass-glow')!
  return sanitizeFx({ intensity: 100, sensitivity: p.sensitivity, smoothing: p.smoothing, rules: presetRules(p) })
}

/** The stored text (or null) to Live settings: anything that is not a JSON object gives the default, an object is sanitised like a region's. */
export function parseLiveFx(raw: string | null): FxSettings {
  try {
    const v: unknown = raw ? JSON.parse(raw) : null
    if (v && typeof v === 'object' && !Array.isArray(v)) return sanitizeFx(v)
  } catch {
    /* damaged: fall through */
  }
  return defaultLiveFx()
}
