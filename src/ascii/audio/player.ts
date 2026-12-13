// Live playback of the mix through Web Audio, kept in step with a video / GIF clock. Framework-free.
//
// Graph:  per audible item  BufferSource -> fade GainNode (0..1 envelope automation) -> level GainNode (gain x mute)
//         -> master GainNode (spec master gain) -> DynamicsCompressor (limiter) -> preview volume -> destination.
// Gain / mute / master / preview volume are live (smoothed params, nothing restarts); anything that changes
// WHEN or WHAT is heard (clip moved / trimmed / added / removed, fades, new buffers, duration, seek, loop wrap)
// reschedules every voice from the current time.
//
// The scheduling decisions are pure functions (planVoices, voiceLevel, shouldResync, structureKey) so a script can test them.

import { fin } from './clips'
import { pcmDuration } from './mix'
import { MAX_MIX_SECONDS, originalWindow, type AudioSpec, type Pcm } from './types'

// ---------------------------------------------------------------- pure planning

/** Seconds between "now" and the first scheduled sample; the plan is made for the time the audio will really sound. */
export const START_LEAD = 0.04
/** Drift (s) between the player's clock and the source's clock above which the voices are rescheduled. */
export const DRIFT_LIMIT = 0.08
/** Minimum time (ms) between two drift corrections, unless the jump is large (loop wrap, seek). */
export const RESYNC_MIN_GAP_MS = 250
/** A jump larger than this (s) is always corrected at once. */
export const BIG_JUMP = 0.5

export interface PlanInput {
  spec: Pick<AudioSpec, 'original' | 'clips'>
  /** Length (s) of the video's own sound; 0 / absent when it has none. */
  originalDuration: number
  /** Length (s) of each clip's decoded audio, by clip id (clips without audio are absent). */
  clipDurations: ReadonlyMap<string, number>
  /** Timeline length (s). Nothing is scheduled beyond it (the source loops there). */
  duration: number
}

/** One buffer source to start. All times in seconds. */
export interface VoicePlan {
  /** 'original' or the clip id. */
  key: string
  /** Start this long after the reference moment (> 0 for clips that begin later on the timeline). */
  delay: number
  /** Where in the buffer playback begins. */
  offset: number
  /** How long it plays. */
  length: number
  /** Fade envelope (0..1) as linear ramp points; `at` counts from the moment this voice starts sounding. First point is at 0. */
  envelope: { at: number; v: number }[]
}


/**
 * One buffer source: the audio at `offset` placed at timeline `start`, audible for `eff` seconds, with linear fades,
 * seen from timeline time `t`. Same extent and fade shape as mixdown(); null when nothing of it is left to play.
 */
function planSegment(key: string, start: number, offset: number, eff: number, fadeIn: number, fadeOut: number, total: number, t: number): VoicePlan | null {
  if (!(eff > 0)) return null
  const end = Math.min(start + eff, total)
  if (t >= end - 1e-4) return null
  const fi = fadeIn
  const fo = fadeOut
  const l0 = Math.max(0, t - start)
  const l1 = end - start
  if (l1 - l0 <= 1e-6) return null
  const env = (l: number) => {
    let g = 1
    if (fi > 0 && l < fi) g *= l / fi
    if (fo > 0 && eff - l < fo) g *= (eff - l) / fo
    return Math.min(1, Math.max(0, g))
  }
  const marks = [l0, fi, eff - fo, l1]
  // Overlapping fades make a curved product: a few extra marks keep the straight lines close to it.
  if (eff - fo < fi) for (let k = 1; k <= 8; k++) marks.push(eff - fo + ((fi - (eff - fo)) * k) / 9)
  marks.sort((a, b) => a - b)
  const envelope: VoicePlan['envelope'] = []
  for (const l of marks) {
    if (!(l >= l0 && l <= l1)) continue
    const at = l - l0
    if (envelope.length && at - envelope[envelope.length - 1]!.at < 1e-6) continue
    envelope.push({ at, v: env(l) })
  }
  return { key, delay: Math.max(0, start - t), offset: offset + l0, length: l1 - l0, envelope }
}

/** Everything that has to start so the mix sounds from timeline time `t` on. */
export function planVoices(p: PlanInput, t: number): VoicePlan[] {
  const out: VoicePlan[] = []
  t = Math.max(0, fin(t))
  const total = Math.min(MAX_MIX_SECONDS, Math.max(0, fin(p.duration)))
  if (p.originalDuration > 0) {
    // The video's own sound plays between its cuts, read from the same position (it is in step with the picture).
    const o = p.spec.original
    const w = originalWindow(o, p.originalDuration)
    const len = w.to - w.from
    const v = planSegment('original', w.from, w.from, len, Math.min(o.fadeIn, len), Math.min(o.fadeOut, len), total, t)
    if (v) out.push(v)
  }
  for (const c of p.spec.clips) {
    const len = p.clipDurations.get(c.id)
    if (!len || len <= 0) continue
    const eff = Math.min(c.duration, Math.max(0, len - c.offset))
    const v = planSegment(c.id, c.start, c.offset, eff, Math.min(c.fadeIn, c.duration), Math.min(c.fadeOut, c.duration), total, t)
    if (v) out.push(v)
  }
  return out
}

/** The steady gain of a voice: its clip / original gain, 0 while muted. (Master is a separate node.) */
export function voiceLevel(spec: Pick<AudioSpec, 'original' | 'clips'>, key: string): number {
  if (key === 'original') return spec.original.muted ? 0 : Math.max(0, spec.original.gain)
  const c = spec.clips.find((x) => x.id === key)
  return !c || c.muted ? 0 : Math.max(0, c.gain)
}

/**
 * Whether to reschedule: `expected` is where the player believes the timeline is, `actual` the source's time.
 * Small drift is corrected at most every RESYNC_MIN_GAP_MS; a big jump (loop wrap, seek) at once.
 */
export function shouldResync(expected: number, actual: number, msSinceLastResync: number): boolean {
  const d = Math.abs(expected - actual)
  if (!(d === d)) return false
  if (d > BIG_JUMP) return true
  return d > DRIFT_LIMIT && msSinceLastResync >= RESYNC_MIN_GAP_MS
}

/**
 * A string that changes exactly when a voice would have to be rescheduled (not for gain / mute / master changes).
 * `ident` numbers buffers (any stable per-object id).
 */
export function structureKey(p: Pick<PlanInput, 'spec' | 'duration'> & { originalId: number; clipIds: ReadonlyMap<string, number> }): string {
  return JSON.stringify([
    p.duration,
    p.originalId,
    [p.spec.original.from, p.spec.original.to, p.spec.original.fadeIn, p.spec.original.fadeOut],
    p.spec.clips.map((c) => [c.id, p.clipIds.get(c.id) ?? 0, c.start, c.offset, c.duration, c.fadeIn, c.fadeOut]),
  ])
}

// ---------------------------------------------------------------- the player

export interface PlayerContent {
  spec: Pick<AudioSpec, 'masterGain' | 'original' | 'clips'>
  original: Pcm | null
  clips: ReadonlyMap<string, Pcm>
  /** Timeline length (s). */
  duration: number
}

interface Voice {
  key: string
  src: AudioBufferSourceNode
  fade: GainNode
  level: GainNode
}


export class AudioPlayer {
  /** The source's current time; set by the owner. Used when the player has to restart itself. */
  clock: () => number = () => 0
  /** Playback is wanted (start() was called and stop() was not). True even while the context is suspended. */
  wanted = false
  /** Voices are scheduled on a running context. */
  running = false

  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private volume: GainNode | null = null
  private voices: Voice[] = []
  private buffers = new WeakMap<Pcm, AudioBuffer>()
  private content: PlayerContent | null = null
  private key = ''
  private ids = new WeakMap<Pcm, number>()
  private nextId = 1
  private anchorCtx = 0
  private anchorT = 0
  private lastResync = 0
  private vol = 1
  private muted = false
  private failed = false
  private disposed = false

  /** Called after the context became running while playback was wanted (the owner may refresh its UI). */
  onRunning: (() => void) | null = null

  // ------------------------------------------------------------- context

  private hasContent(): boolean {
    const c = this.content
    return !!c && !!c.spec && (!!c.original || c.clips.size > 0)
  }

  private ensureCtx(): AudioContext | null {
    if (this.ctx) return this.ctx
    if (this.failed || this.disposed || !this.hasContent()) return null
    const Ctor: typeof AudioContext | undefined = globalThis.AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) {
      this.failed = true
      return null
    }
    try {
      const ctx = new Ctor({ latencyHint: 'interactive' })
      const master = ctx.createGain()
      const comp = ctx.createDynamicsCompressor()
      comp.threshold.value = -3
      comp.knee.value = 6
      comp.ratio.value = 12
      comp.attack.value = 0.003
      comp.release.value = 0.12
      const volume = ctx.createGain()
      master.connect(comp)
      comp.connect(volume)
      volume.connect(ctx.destination)
      this.ctx = ctx
      this.master = master
      this.volume = volume
      ctx.onstatechange = () => {
        if (ctx.state === 'running' && this.wanted && !this.running && !this.disposed) {
          this.start(this.clock())
          this.onRunning?.()
        }
      }
      this.applyLive(true)
      return ctx
    } catch {
      this.failed = true
      return null
    }
  }

  /** Create / resume the context. Call it from the gesture that starts playback. Creates nothing without sound content. */
  unlock(): void {
    if (this.disposed) return
    const ctx = this.ensureCtx() ?? this.ctx
    if (ctx && ctx.state !== 'running') void ctx.resume().catch(() => {})
  }

  /** Resumes an existing, suspended context (browsers only allow it from a gesture); never creates one. */
  resume(): void {
    const ctx = this.ctx
    if (ctx && !this.disposed && ctx.state !== 'running') void ctx.resume().catch(() => {})
  }

  // ------------------------------------------------------------- content and live parameters

  /** Sets what to play. A structural change while playing reschedules from the source's current time. */
  setContent(c: PlayerContent): void {
    this.content = c
    const key = this.structure(c)
    const changed = key !== this.key
    this.key = key
    this.applyLive(false)
    if (changed && this.wanted && !this.disposed) this.start(this.clock())
  }

  private id(p: Pcm | null): number {
    if (!p) return 0
    let n = this.ids.get(p)
    if (!n) this.ids.set(p, (n = this.nextId++))
    return n
  }

  private structure(c: PlayerContent): string {
    const clipIds = new Map<string, number>()
    for (const cl of c.spec.clips) clipIds.set(cl.id, this.id(c.clips.get(cl.id) ?? null))
    return structureKey({
      spec: c.spec,
      duration: c.duration,
      originalId: this.id(c.original),
      clipIds,
    })
  }

  /** Preview-only loudness (0..1) and mute. Never part of an export. */
  setPreviewVolume(volume: number, muted: boolean): void {
    this.vol = Math.min(1, Math.max(0, fin(volume, 1)))
    this.muted = muted
    this.applyLive(false)
  }

  private applyLive(immediate: boolean): void {
    const ctx = this.ctx
    if (!ctx || !this.master || !this.volume) return
    const now = ctx.currentTime
    const set = (p: AudioParam, v: number) => {
      if (immediate) p.setValueAtTime(v, now)
      else p.setTargetAtTime(v, now, 0.015)
    }
    const c = this.content
    set(this.master.gain, c ? Math.max(0, c.spec.masterGain) : 1)
    set(this.volume.gain, this.muted ? 0 : this.vol * this.vol)
    if (c) for (const v of this.voices) set(v.level.gain, voiceLevel(c.spec, v.key))
  }

  // ------------------------------------------------------------- transport

  private buffer(ctx: AudioContext, pcm: Pcm): AudioBuffer {
    let b = this.buffers.get(pcm)
    if (!b) {
      const len = pcm.channels[0]?.length ?? 0
      b = ctx.createBuffer(pcm.channels.length, len, pcm.sampleRate)
      pcm.channels.forEach((ch, i) => b!.copyToChannel(ch as Float32Array<ArrayBuffer>, i))
      this.buffers.set(pcm, b)
    }
    return b
  }

  /** Where the player believes the timeline is now (extrapolated from when it started). */
  position(): number {
    const ctx = this.ctx
    return ctx && this.running ? this.anchorT + (ctx.currentTime - this.anchorCtx) : 0
  }

  /** (Re)starts playback at timeline time `t`: stops whatever sounds and schedules everything from `t`. */
  start(t: number): void {
    if (this.disposed) return
    this.wanted = true
    this.silenceVoices()
    this.running = false
    this.lastResync = performance.now()
    const c = this.content
    const ctx = this.ensureCtx()
    if (!c || !ctx || !this.master) return
    if (ctx.state !== 'running') {
      void ctx.resume().catch(() => {})
      return
    }
    const when = ctx.currentTime + START_LEAD
    const tPlan = Math.max(0, fin(t)) + START_LEAD
    const clipDurations = new Map<string, number>()
    for (const [id, p] of c.clips) clipDurations.set(id, pcmDuration(p))
    const plan = planVoices({ spec: c.spec, originalDuration: c.original ? pcmDuration(c.original) : 0, clipDurations, duration: c.duration }, tPlan)
    for (const v of plan) {
      const pcm = v.key === 'original' ? c.original : c.clips.get(v.key)
      if (!pcm || v.length <= 0) continue
      const src = ctx.createBufferSource()
      src.buffer = this.buffer(ctx, pcm)
      const fade = ctx.createGain()
      const level = ctx.createGain()
      const at = when + v.delay
      fade.gain.setValueAtTime(v.envelope[0]?.v ?? 1, at)
      for (let i = 1; i < v.envelope.length; i++) fade.gain.linearRampToValueAtTime(v.envelope[i]!.v, at + v.envelope[i]!.at)
      level.gain.value = voiceLevel(c.spec, v.key)
      src.connect(fade)
      fade.connect(level)
      level.connect(this.master)
      const voice: Voice = { key: v.key, src, fade, level }
      src.onended = () => {
        src.disconnect()
        fade.disconnect()
        level.disconnect()
        const i = this.voices.indexOf(voice)
        if (i >= 0) this.voices.splice(i, 1)
      }
      try {
        src.start(at, Math.max(0, v.offset), v.length)
      } catch {
        continue
      }
      this.voices.push(voice)
    }
    this.anchorCtx = when
    this.anchorT = tPlan
    this.running = true
  }

  /** Pause: silences everything quickly (no click) and forgets the play intent. */
  stop(): void {
    this.wanted = false
    this.running = false
    this.silenceVoices()
  }

  private silenceVoices(): void {
    const ctx = this.ctx
    const old = this.voices
    this.voices = []
    if (!ctx) return
    const now = ctx.currentTime
    for (const v of old) {
      try {
        v.level.gain.cancelScheduledValues(now)
        v.level.gain.setTargetAtTime(0, now, 0.004)
        v.src.stop(now + 0.03)
      } catch {
        /* already stopped */
      }
    }
  }

  /** Call with the source's time on its frame callbacks: reschedules when the two clocks drifted apart. */
  frame(sourceTime: number): void {
    if (!this.running || !this.ctx) return
    if (shouldResync(this.position(), sourceTime, performance.now() - this.lastResync)) this.start(sourceTime)
  }

  dispose(): void {
    this.disposed = true
    this.wanted = false
    this.running = false
    this.silenceVoices()
    const ctx = this.ctx
    this.ctx = this.master = this.volume = null
    this.onRunning = null
    if (ctx) {
      ctx.onstatechange = null
      void ctx.close().catch(() => {})
    }
  }
}
