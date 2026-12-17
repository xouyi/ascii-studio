// SequenceSource: several pictures, GIFs and videos in a row (with transitions) as ONE FrameSource, so the preview, the
// timeline and every exporter treat it like any other clip. The time maths are in sequenceTimeline.ts (pure, tested).
//
//  - The clock is the sequence's own (a pure function of when playing started, like StillClipSource). Child videos are
//    slaved to it: they play natively while on screen and are re-seeked when they drift.
//  - seek(t) is deterministic: it moves every clip that is on screen at t to its exact time and resolves when they are
//    there, so the same t always draws the same picture (also inside a transition).
//  - draw() blends on the canvas it is given (the converter's pixel canvas), so the ASCII look applies to the blended picture.
//  - No `scan` and no `openReader`: exports take the generic seek-based path (slower, exact).
//  - Disposing the sequence disposes every clip's source. `release()` detaches it WITHOUT touching them (the app builds a
//    new sequence over the same loaded sources after an edit).

import { clampClock, clockEnded, clockTime, type FrameSource } from './source'
import { ENGINE_RATE, type Pcm } from './audio/types'
import {
  buildSequenceSound, clipLength, clipSourceIn, layoutSequence, motionTransform, segmentsAt,
  type SeqClipSpec, type SeqLayout, type SeqSegment, type SeqSoundSource,
} from './sequenceTimeline'

export interface SequenceClip {
  spec: SeqClipSpec
  /** The loaded file. A picture, a GIF or a video; owned by the sequence once it is built (see dispose). */
  source: FrameSource
}

/** A playing child video further than this (s) from where the sequence clock says it should be is moved. */
const DRIFT = 0.3
/** Upcoming videos are positioned at their first frame this long (s) before they are needed. */
const PREROLL = 1.2
/** Decoded sound of videos is kept (as it was decoded, whole file) up to this many seconds in total; the rest is decoded again on demand. */
const SOUND_CACHE_SECONDS = 10 * 60

// Decoded sound per loaded file, oldest first. Module level: a new SequenceSource is made after every edit and must not decode again.
const soundCache = new Map<FrameSource, AudioBuffer>()
const noSound = new WeakSet<FrameSource>()
function cacheSound(src: FrameSource, buf: AudioBuffer) {
  soundCache.delete(src)
  soundCache.set(src, buf)
  let total = 0
  for (const b of soundCache.values()) total += b.duration
  for (const [k, b] of soundCache) {
    if (total <= SOUND_CACHE_SECONDS || soundCache.size <= 1) break
    soundCache.delete(k)
    total -= b.duration
  }
}
/** Drops the remembered sound of a source that is being thrown away. */
export function forgetSequenceSound(src: FrameSource) {
  soundCache.delete(src)
}

function viewOf(buf: AudioBuffer): Pcm {
  const channels: Float32Array[] = []
  for (let i = 0; i < Math.min(2, buf.numberOfChannels); i++) channels.push(buf.getChannelData(i))
  return { sampleRate: buf.sampleRate, channels }
}

export class SequenceSource implements FrameSource {
  readonly kind = 'video' as const
  readonly isAnimated = true
  readonly width: number
  readonly height: number
  readonly duration: number
  readonly layout: SeqLayout
  silent = false

  private clips: SequenceClip[]
  private pos = 0
  private isPlaying = false
  private loop = true
  private from = 0
  private startedAt = 0
  private raf = 0
  private listeners = new Set<() => void>()
  private once: (() => void) | null = null
  private released = false
  private disposed = false
  /** False while the clips are being moved to a new time: the picture may still change. */
  private settled = true
  private seekGen = 0
  /** Child videos being re-seeked by the playing clock, and ones already positioned for what comes next. */
  private resyncing = new Set<number>()
  private primed = new Set<number>()
  /** How long a child video takes to follow a seek (s); the next seek aims that much ahead. */
  private lead = 0.12
  private audioTask: Promise<AudioBuffer | null> | null = null

  constructor(clips: SequenceClip[], readonly name = 'Sequence') {
    this.clips = clips
    const first = clips[0]?.source
    this.width = first?.width ?? 1
    this.height = first?.height ?? 1
    this.layout = layoutSequence(
      clips.map((c) => clipLength(c.spec, c.source.duration)),
      clips.map((c) => c.spec.after),
    )
    this.duration = this.layout.total
    for (const c of clips) c.source.pause()
  }

  get time() {
    return this.pos
  }
  get playing() {
    return this.isPlaying
  }
  /** The picture is a function of the position once every clip has arrived at it (equal ids = equal pictures). */
  get frameId(): number | undefined {
    return this.settled && !this.isPlaying ? this.pos : undefined
  }

  // ------------------------------------------------------------------ clips follow the clock

  private sourceTime(i: number, local: number): number {
    const c = this.clips[i]!
    const t = clipSourceIn(c.spec) + local
    const d = c.source.duration
    return d > 0 ? Math.min(t, Math.max(0, d - 1e-3)) : t
  }

  private pauseChildren(except?: ReadonlySet<number>) {
    for (let i = 0; i < this.clips.length; i++) {
      if (except?.has(i)) continue
      const s = this.clips[i]!.source
      if (s.playing) s.pause()
    }
  }

  /** While playing: positions what is on screen, starts the videos that should run and prepares the next one. */
  private follow() {
    const segs = segmentsAt(this.layout, this.pos)
    const active = new Set(segs.map((s) => s.index))
    for (const s of segs) {
      const c = this.clips[s.index]!
      if (c.spec.kind === 'gif') {
        void c.source.seek(this.sourceTime(s.index, s.local))
      } else if (c.spec.kind === 'video') {
        this.driveVideo(s.index, this.sourceTime(s.index, s.local))
      }
    }
    this.pauseChildren(active)
    // The clip after the last one on screen is moved to its first frame shortly before it begins.
    const last = active.size > 0 ? Math.max(...active) : -1
    for (let i = last + 1; i < this.clips.length && this.layout.starts[i]! - this.pos < PREROLL; i++) {
      const c = this.clips[i]!
      if (c.spec.kind === 'image' || this.primed.has(i)) continue
      this.primed.add(i)
      void c.source.seek(clipSourceIn(c.spec))
    }
  }

  private driveVideo(i: number, want: number) {
    const v = this.clips[i]!.source
    if (this.resyncing.has(i)) return
    const off = Math.abs(v.time - want)
    if (v.playing ? off <= DRIFT : off <= 0.1) {
      if (!v.playing) v.play()
      return
    }
    this.resyncing.add(i)
    const t0 = performance.now()
    void v.seek(Math.min(want + this.lead, Math.max(0, v.duration - 1e-3))).then(() => {
      this.resyncing.delete(i)
      this.lead = Math.min(0.5, Math.max(0.03, (performance.now() - t0) / 1000))
      if (this.isPlaying && !this.released && !this.disposed) v.play()
    })
  }

  // ------------------------------------------------------------------ the clock

  private anchor() {
    this.from = this.pos
    this.startedAt = performance.now()
  }
  private emit(force = false) {
    void force
    if (this.silent) return
    for (const cb of [...this.listeners]) cb()
  }
  private tick = (now: number) => {
    this.raf = 0
    if (!this.isPlaying || this.released || this.disposed) return
    const total = this.duration
    const elapsed = (now - this.startedAt) / 1000
    const ended = !this.loop && clockEnded(this.from, elapsed, total)
    this.pos = clockTime(this.from, elapsed, total, this.loop)
    if (ended) {
      this.isPlaying = false
      this.pauseChildren()
      this.emit(true)
      const done = this.once
      this.once = null
      done?.()
      return
    }
    // A wrapped position becomes the new anchor so the arithmetic stays small.
    if (this.from + Math.max(0, elapsed) >= total) {
      this.from = this.pos
      this.startedAt = now
      this.primed.clear()
    }
    this.follow()
    this.emit()
    this.raf = requestAnimationFrame(this.tick)
  }

  play() {
    if (this.isPlaying || this.released || this.disposed || !(this.duration > 0)) return
    if (this.pos >= this.duration - 1e-3) this.pos = 0
    this.isPlaying = true
    this.anchor()
    this.follow()
    this.raf = requestAnimationFrame(this.tick)
    this.emit(true)
  }
  pause() {
    const was = this.isPlaying
    this.isPlaying = false
    cancelAnimationFrame(this.raf)
    this.raf = 0
    this.pauseChildren()
    if (was && !this.disposed) this.emit(true)
  }

  async seek(t: number) {
    if (this.disposed) return
    const gen = ++this.seekGen
    this.pos = clampClock(t, this.duration)
    if (this.isPlaying) this.anchor()
    this.settled = false
    this.primed.clear()
    const segs = segmentsAt(this.layout, this.pos)
    this.pauseChildren(new Set(segs.map((s) => s.index)))
    await Promise.all(
      segs.map((s) => {
        const c = this.clips[s.index]!
        return c.spec.kind === 'image' ? Promise.resolve() : c.source.seek(this.sourceTime(s.index, s.local))
      }),
    )
    if (gen === this.seekGen) this.settled = true
    if (!this.disposed) this.emit(true)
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
      // A hidden tab reports no animation frames; the sequence's length is the fallback.
      timer = window.setTimeout(() => {
        this.pause()
        finish()
      }, this.duration * 1000 + 2000)
      this.play()
    })
    this.loop = true
  }

  // ------------------------------------------------------------------ the picture

  draw(ctx: CanvasRenderingContext2D, dw: number, dh: number) {
    const segs: SeqSegment[] = segmentsAt(this.layout, this.pos)
    for (let n = 0; n < segs.length; n++) {
      const s = segs[n]!
      const src = this.clips[s.index]!.source
      ctx.save()
      if (n === 0 && s.black) {
        ctx.fillStyle = '#000'
        ctx.fillRect(0, 0, dw, dh)
      }
      ctx.globalAlpha = s.alpha
      // "Cover": the clip is scaled to fill the frame and centred, so the frame never changes size.
      const k = Math.max(dw / src.width, dh / src.height)
      const w = src.width * k
      const h = src.height * k
      ctx.beginPath()
      ctx.rect(0, 0, dw, dh)
      ctx.clip()
      ctx.translate((dw - w) / 2, (dh - h) / 2)
      const spec = this.clips[s.index]!.spec
      if (spec.kind === 'image' && spec.motion && spec.motion !== 'none') {
        // Linear over the clip's whole length; scaled about the picture's own centre, so the frame stays covered.
        const m = motionTransform(spec.motion, s.local / this.layout.lens[s.index]!)
        ctx.translate(w / 2 + m.dx * w, h / 2)
        ctx.scale(m.scale, m.scale)
        ctx.translate(-w / 2, -h / 2)
      }
      src.draw(ctx, w, h)
      ctx.restore()
    }
  }

  subscribe(cb: () => void) {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  // ------------------------------------------------------------------ sound

  /**
   * The sequence's own sound: every video's sound placed at its clip's start (trimmed, with the ramps of its transitions).
   * Built once per sequence object. Videos are decoded one at a time and not kept beyond SOUND_CACHE_SECONDS, so memory is
   * the result plus (at most) the cache plus one decode in flight. Null when no clip has sound.
   */
  audio(): Promise<AudioBuffer | null> {
    this.audioTask ??= this.buildAudio().catch(() => null)
    return this.audioTask
  }
  private async buildAudio(): Promise<AudioBuffer | null> {
    if (typeof AudioBuffer === 'undefined') return null
    const sources: SeqSoundSource[] = this.clips.map((c) => ({ srcIn: clipSourceIn(c.spec), mayHaveSound: c.spec.kind === 'video' && !!c.source.audio }))
    let out: AudioBuffer | null = null
    const pcm = await buildSequenceSound(
      this.layout,
      sources,
      (i) => this.decode(i),
      ENGINE_RATE,
      () => this.disposed || this.released,
      (n) => {
        out = new AudioBuffer({ length: n, numberOfChannels: 2, sampleRate: ENGINE_RATE })
        return [out.getChannelData(0), out.getChannelData(1)]
      },
    )
    return pcm ? (out as AudioBuffer | null) : null
  }
  private async decode(i: number): Promise<Pcm | null> {
    const src = this.clips[i]!.source
    if (noSound.has(src)) return null
    let buf = soundCache.get(src) ?? null
    if (buf) {
      cacheSound(src, buf) // most recently used
    } else {
      buf = await src.audio!()
      src.releaseAudio?.()
      if (!buf || buf.length === 0) {
        noSound.add(src)
        return null
      }
      cacheSound(src, buf)
    }
    return viewOf(buf)
  }

  // ------------------------------------------------------------------ ending

  /** The app replaced this sequence with a new one over the same clips: stops it; the clips live on. */
  release() {
    if (this.released) return
    this.released = true
    this.pause()
    this.listeners.clear()
    const done = this.once
    this.once = null
    done?.()
  }
  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.release()
    for (const c of this.clips) {
      forgetSequenceSound(c.source)
      c.source.dispose()
    }
  }
}
