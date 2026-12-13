// LoopSource: one video or GIF clip of K seconds (already trimmed) played again and again from its start until L seconds, as ONE
// FrameSource: the timeline, the preview and every exporter see an ordinary clip that is L long. The last pass is simply cut at L.
//
//  - The clock is the wrapper's own (a pure function of when playing started). The inner clip is slaved to it: it plays natively
//    and wraps by itself at K; whenever it drifts from `clock mod K` (the cut at L, a hidden tab) it is moved.
//  - seek(t) puts the inner clip at t mod K, so the same t always draws the same picture.
//  - No `scan` and no `openReader`: exports take the generic seek-based path (exact, slower), like a sequence.
//  - No `audio`: the video's own sound is fed by the app from the file itself (it is not repeated).
//  - `release()` detaches the wrapper WITHOUT touching the inner clip (the app builds a new wrapper after every edit).

import { clampClock, clockEnded, clockTime, type FrameSource } from './source'
import { END_GUARD } from './sequenceTimeline'
import { MAX_MIX_SECONDS } from './audio/types'

/** Longest a looped project may be (the engine's mix cap). */
export const MAX_LOOP_SECONDS = MAX_MIX_SECONDS
/** A loop shorter than the kept range by less than this (s) is no loop. */
export const MIN_LOOP_EXTRA = 0.01
/** The inner clip may differ this much (s) from where the clock says before it is moved. */
const DRIFT = 0.25
/** A usable loop length for a clip of `kept` seconds: > kept (by MIN_LOOP_EXTRA), at most MAX_LOOP_SECONDS; null otherwise. Pure. */
export function cleanLoop(v: unknown, kept: number): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || !(kept > 0)) return null
  const l = Math.min(MAX_LOOP_SECONDS, v)
  return l > kept + MIN_LOOP_EXTRA ? l : null
}

/** Which pass of a `kept`-second clip a timeline time `t` (0..total) is in, and the time inside the clip. Pure; the very end stays on the last frame. */
export function loopMap(t: number, kept: number, total: number): { pass: number; local: number } {
  if (!(kept > 0)) return { pass: 0, local: 0 }
  const tt = Math.min(Math.max(0, Number.isFinite(t) ? t : 0), Math.max(0, total - END_GUARD))
  const pass = Math.floor(tt / kept + 1e-9)
  return { pass, local: Math.min(Math.max(0, tt - pass * kept), kept) }
}

/** The start time of every frame over `total` seconds when the clip's frames (relative to its start, `kept` long) repeat. Pure. */
export function repeatFrameTimes(times: readonly number[], kept: number, total: number): number[] {
  const out: number[] = []
  if (!(kept > 0) || times.length === 0) return out
  for (let pass = 0; pass * kept < total - 1e-9; pass++) {
    for (const t of times) {
      const at = pass * kept + t
      if (at < total - 1e-9) out.push(at)
    }
  }
  return out
}

export class LoopSource implements FrameSource {
  readonly duration: number
  readonly frameTimes?: number[]
  /** No fast paths: the exporter falls back to its exact seek path. */
  readonly scan = undefined
  readonly openReader = undefined
  private readonly kept: number
  private pass = 0
  private pos = 0
  private isPlaying = false
  private loop = true
  private from = 0
  private startedAt = 0
  private raf = 0
  private resyncing = false
  private listeners = new Set<() => void>()
  private unsub: () => void
  private once: (() => void) | null = null
  private released = false
  private disposed = false

  /** `resume`: the timeline time to continue from when the clip is already playing (a rebuild after an edit). */
  constructor(private inner: FrameSource, readonly total: number, resume?: number) {
    this.kept = inner.duration
    this.duration = total
    const times = inner.frameTimes
    if (times && times.length) this.frameTimes = repeatFrameTimes(times, this.kept, total)
    this.unsub = inner.subscribe(this.onInner)
    this.pass = loopMap(resume ?? 0, this.kept, total).pass
    if (inner.playing) {
      const t = clampClock(resume ?? inner.time, total)
      this.pos = t
      this.pass = loopMap(t, this.kept, total).pass
      this.isPlaying = true
      this.anchor()
      this.raf = requestAnimationFrame(this.tick)
    }
  }

  // ------------------------------------------------------------------ the clock

  private elapsed() {
    return (performance.now() - this.startedAt) / 1000
  }
  private anchor() {
    this.from = this.pos
    this.startedAt = performance.now()
  }
  /** Timeline position now: the clock while playing, else the last pass plus where the inner clip is (it may have been moved directly). */
  private now(): number {
    if (this.isPlaying) return clockTime(this.from, this.elapsed(), this.duration, this.loop)
    return Math.min(this.pass * this.kept + this.inner.time, this.duration)
  }
  private emit() {
    if (this.silent || this.disposed) return
    for (const cb of [...this.listeners]) cb()
  }
  /** Frames and play / pause events of the inner clip are ours. While playing each one carries the clock's time (the `time` getter). */
  private onInner = () => {
    if (this.released || this.disposed) return
    this.emit()
  }

  /** While playing: keeps the inner clip where the clock says (it wraps at K by itself; only the cut at L and stalls need a move). */
  private follow() {
    const want = loopMap(this.pos, this.kept, this.duration).local
    const inner = this.inner
    if (this.resyncing) return
    const off = Math.abs(inner.time - want)
    const near = Math.min(off, this.kept - off) <= DRIFT
    if (inner.playing && near) return
    if (!inner.playing && near) {
      inner.play()
      return
    }
    this.resyncing = true
    void inner.seek(Math.min(want + 0.08, Math.max(0, this.kept - END_GUARD))).then(() => {
      this.resyncing = false
      if (this.isPlaying && !this.released && !this.disposed) inner.play()
    })
  }

  private tick = (at: number) => {
    void at
    this.raf = 0
    if (!this.isPlaying || this.released || this.disposed) return
    const elapsed = this.elapsed()
    const ended = !this.loop && clockEnded(this.from, elapsed, this.duration)
    this.pos = clockTime(this.from, elapsed, this.duration, this.loop)
    this.pass = loopMap(this.pos, this.kept, this.duration).pass
    if (ended) {
      this.isPlaying = false
      this.inner.pause()
      // The inner clip rests on the last frame of the last pass, so a paused read of `time` is the end.
      void this.inner.seek(loopMap(this.pos, this.kept, this.duration).local + (this.frameTimes ? 1e-6 : 0)).then(() => {
        this.emit()
        const done = this.once
        this.once = null
        done?.()
      })
      return
    }
    // A wrapped position becomes the new anchor so the arithmetic stays small.
    if (this.from + Math.max(0, elapsed) >= this.duration) this.anchor()
    this.follow()
    this.raf = requestAnimationFrame(this.tick)
  }

  // ------------------------------------------------------------------ FrameSource

  get kind() {
    return this.inner.kind
  }
  get name() {
    return this.inner.name
  }
  get width() {
    return this.inner.width
  }
  get height() {
    return this.inner.height
  }
  get isAnimated() {
    return this.inner.isAnimated
  }
  get notice() {
    return this.inner.notice
  }
  get live() {
    return this.inner.live
  }
  get time() {
    return this.now()
  }
  get playing() {
    return this.isPlaying
  }
  /** Equal ids = equal pictures. A GIF's ids count on through the passes so that frame stepping (frameTimes) works over the whole length. */
  get frameId(): number | undefined {
    const id = this.inner.frameId
    if (id === undefined) return undefined
    const n = this.inner.frameTimes?.length ?? 0
    if (n === 0) return id
    return id + loopMap(this.now(), this.kept, this.duration).pass * n
  }
  get silent() {
    return this.inner.silent
  }
  set silent(v: boolean | undefined) {
    this.inner.silent = v
  }

  play() {
    if (this.isPlaying || this.released || this.disposed || !(this.duration > 0)) return
    const t = this.now()
    this.pos = t >= this.duration - 1e-3 ? 0 : t
    this.pass = loopMap(this.pos, this.kept, this.duration).pass
    this.isPlaying = true
    this.anchor()
    this.follow()
    if (!this.inner.playing && !this.resyncing) this.inner.play()
    this.raf = requestAnimationFrame(this.tick)
    this.emit()
  }
  pause() {
    const was = this.isPlaying
    if (was) {
      this.pos = this.now()
      this.pass = loopMap(this.pos, this.kept, this.duration).pass
    }
    this.isPlaying = false
    cancelAnimationFrame(this.raf)
    this.raf = 0
    this.inner.pause()
    if (was && !this.disposed) this.emit()
  }
  async seek(t: number) {
    if (this.disposed) return
    this.pos = clampClock(t, this.duration)
    const m = loopMap(this.pos, this.kept, this.duration)
    this.pass = m.pass
    if (this.isPlaying) this.anchor()
    await this.inner.seek(m.local + (this.frameTimes ? 1e-6 : 0))
    if (!this.disposed) this.emit()
  }

  async playOnce(signal?: AbortSignal) {
    this.pause()
    this.loop = false
    await this.seek(0)
    await new Promise<void>((resolve) => {
      let timer = 0
      const finish = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        this.once = null
        resolve()
      }
      const onAbort = () => {
        this.pause()
        finish()
      }
      if (signal?.aborted || this.released || this.disposed) return finish()
      this.once = finish
      signal?.addEventListener('abort', onAbort, { once: true })
      // A hidden tab reports no animation frames; the length is the fallback.
      timer = window.setTimeout(() => {
        this.pause()
        finish()
      }, this.duration * 1000 + 2000)
      this.play()
    })
    this.loop = true
  }

  draw(ctx: CanvasRenderingContext2D, dw: number, dh: number) {
    this.inner.draw(ctx, dw, dh)
  }
  subscribe(cb: () => void) {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  /** The app replaced this wrapper with a new one over the same clip: stops its clock; the inner clip lives on (and keeps playing). */
  release() {
    if (this.released) return
    this.released = true
    this.isPlaying = false
    cancelAnimationFrame(this.raf)
    this.raf = 0
    this.unsub()
    this.listeners.clear()
    const done = this.once
    this.once = null
    done?.()
  }
  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.release()
    this.inner.dispose()
  }
}
