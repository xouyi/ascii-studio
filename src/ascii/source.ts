// Frame sources: still image, GIF/animated WebP, video and a procedural demo.

import { MAX_AUDIO_SECONDS } from './audio/types'
import { mediaKind } from './mediaFiles'
import { drawDemoScene, DEMO_DURATION, DEMO_HEIGHT, DEMO_WIDTH } from './demo'

export type SourceKind = 'image' | 'gif' | 'video' | 'demo'

export class SourceError extends Error {}

export interface FrameSource {
  readonly kind: SourceKind
  readonly name: string
  readonly width: number
  readonly height: number
  readonly isAnimated: boolean
  /** Seconds. 0 for stills. */
  readonly duration: number
  readonly time: number
  readonly playing: boolean
  /** Start time of every frame in seconds, when the source has discrete frames (GIF). */
  readonly frameTimes?: number[]
  /** Non-fatal remark to show to the user (for example frame cap). */
  readonly notice?: string
  /**
   * A live feed (camera): frames keep arriving, there is no timeline to seek and no fixed length.
   * `isAnimated` is true and `duration` is 0. Timeline controls and animation exports do not apply.
   */
  readonly live?: boolean
  play(): void
  pause(): void
  seek(t: number): Promise<void>
  /** Plays from 0 to the end exactly once, then resolves. */
  playOnce(signal?: AbortSignal): Promise<void>
  /**
   * Identifies the picture `draw()` gives right now: equal ids mean equal pictures. Undefined when
   * the source cannot tell (a video that is playing or still seeking).
   */
  readonly frameId?: number
  /** Draws the current frame scaled to dw x dh. */
  draw(ctx: CanvasRenderingContext2D, dw: number, dh: number): void
  /** Called whenever a new frame is ready to be drawn. */
  subscribe(cb: () => void): () => void
  dispose(): void
  /**
   * An extra, independent decoder for the same clip. Export uses a few of these so that several
   * frames can be seeked at the same time. Only sources where seeking is slow offer it.
   */
  openReader?(): Promise<FrameReader>
  /**
   * Plays the clip once from the start at `rate` times normal speed and calls `onFrame` with the
   * media time of each frame the browser shows; `draw()` gives that frame inside the callback.
   * Frames may be skipped, so callers must be ready to seek for the ones they did not see.
   * Returns null when the browser cannot report frames.
   */
  scan?(rate: number, onFrame: (mediaTime: number) => void, signal?: AbortSignal): FrameScan | null
  /**
   * The clip's sound, decoded to PCM at 48 kHz, or null when it has none, cannot be decoded or
   * is too large to hold in memory. Only video files offer it.
   */
  audio?(): Promise<AudioBuffer | null>
  /** Forgets the decoded sound kept by `audio()` (the next call decodes again). For callers that cache what they need themselves. */
  releaseAudio?(): void
  /** While true, subscribers are not told about new frames (export moves the playhead constantly). */
  silent?: boolean
}

export interface FrameScan {
  /** Resolves when the clip ended, playback stalled or the scan was stopped. */
  done: Promise<void>
  pause(): void
  resume(): void
  stop(): void
}

export interface FrameReader {
  seek(t: number): Promise<void>
  draw(ctx: CanvasRenderingContext2D, dw: number, dh: number): void
  close(): void
}

const SCAN_STALL_MS = 500
const AUDIO_RATE = 48000
const MAX_AUDIO_FILE = 400 * 1024 * 1024
const MAX_STILL_SIDE = 2400
const MAX_ANIM_SIDE = 640
const MAX_ANIM_BYTES = 320 * 1024 * 1024
const MAX_GIF_FRAMES = 600
const MAX_VIDEO_FILE = 1024 * 1024 * 1024
const MAX_VIDEO_PIXELS = 3840 * 2160

function fit(w: number, h: number, maxSide: number): [number, number] {
  const k = Math.min(1, maxSide / Math.max(w, h))
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))]
}

/** Force the canvas fallback decoder (for testing): `?nodecoder` in the URL. */
function decoderDisabled(): boolean {
  try {
    return new URLSearchParams(location.search).has('nodecoder')
  } catch {
    return false
  }
}

// ---------------------------------------------------------------- still image

/** The generated QR pictures (see qr.ts): every character cell is a block of identical pixels, so they are read with no smoothing. */
export const GRID_PICTURE = /^qr-\d{6}\.png$/

class ImageSource implements FrameSource {
  readonly kind = 'image' as const
  readonly isAnimated = false
  readonly duration = 0
  readonly time = 0
  readonly playing = false
  readonly frameId = 0
  readonly width: number
  readonly height: number
  constructor(readonly name: string, private bitmap: ImageBitmap, private readonly grid = false) {
    this.width = bitmap.width
    this.height = bitmap.height
  }
  play() {}
  pause() {}
  async seek() {}
  async playOnce() {}
  draw(ctx: CanvasRenderingContext2D, dw: number, dh: number) {
    // A grid picture drawn to its cell grid (a whole number of pixels per cell): one pixel per cell, so edges stay exact.
    if (this.grid && this.bitmap.width % dw === 0 && this.bitmap.height % dh === 0) {
      const was = ctx.imageSmoothingEnabled
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(this.bitmap, 0, 0, dw, dh)
      ctx.imageSmoothingEnabled = was
      return
    }
    ctx.drawImage(this.bitmap, 0, 0, dw, dh)
  }
  subscribe() {
    return () => {}
  }
  dispose() {
    this.bitmap.close()
  }
}

// ---------------------------------------------------------- clock based source

abstract class ClockSource implements FrameSource {
  abstract readonly kind: SourceKind
  abstract readonly name: string
  abstract readonly width: number
  abstract readonly height: number
  abstract readonly duration: number
  readonly isAnimated = true
  time = 0
  playing = false
  notice?: string
  protected loop = true
  private listeners = new Set<() => void>()
  private raf = 0
  private last = 0
  private lastKey = Number.NaN
  private onEnd: (() => void) | null = null

  protected frameKey(t: number): number {
    return t
  }
  get frameId(): number {
    return this.frameKey(this.time)
  }
  protected abstract drawAt(ctx: CanvasRenderingContext2D, dw: number, dh: number, t: number): void

  draw(ctx: CanvasRenderingContext2D, dw: number, dh: number) {
    this.drawAt(ctx, dw, dh, this.time)
  }

  subscribe(cb: () => void) {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  silent = false
  private emit(force = false) {
    if (this.silent) return
    const key = this.frameKey(this.time)
    if (!force && key === this.lastKey) return
    this.lastKey = key
    for (const cb of [...this.listeners]) cb()
  }

  private tick = (now: number) => {
    if (!this.playing) return
    const dt = Math.min(0.25, (now - this.last) / 1000)
    this.last = now
    this.time += dt
    if (this.time >= this.duration) {
      if (this.loop) {
        this.time %= this.duration
      } else {
        this.time = this.duration
        this.playing = false
        this.emit(true)
        const done = this.onEnd
        this.onEnd = null
        done?.()
        return
      }
    }
    this.emit()
    this.raf = requestAnimationFrame(this.tick)
  }

  play() {
    if (this.playing) return
    this.playing = true
    this.last = performance.now()
    this.raf = requestAnimationFrame(this.tick)
    this.emit(true)
  }

  pause() {
    const was = this.playing
    this.playing = false
    cancelAnimationFrame(this.raf)
    // Subscribers (audio player, controls) learn about the pause; not while the source is being torn down.
    if (was && !this.disposed) this.emit(true)
  }

  async seek(t: number) {
    this.time = Math.min(Math.max(0, t), this.duration)
    this.emit(true)
  }

  async playOnce(signal?: AbortSignal) {
    this.pause()
    this.loop = false
    await this.seek(0)
    await new Promise<void>((resolve) => {
      const finish = () => {
        this.onEnd = null
        resolve()
      }
      this.onEnd = finish
      signal?.addEventListener('abort', () => {
        this.pause()
        finish()
      }, { once: true })
      if (signal?.aborted) return finish()
      this.play()
    })
    this.loop = true
  }

  private disposed = false
  dispose() {
    this.disposed = true
    this.pause()
    this.listeners.clear()
    this.onEnd?.()
  }
}

class GifSource extends ClockSource {
  readonly kind = 'gif' as const
  readonly duration: number
  readonly frameTimes: number[]
  constructor(
    readonly name: string,
    readonly width: number,
    readonly height: number,
    private frames: ImageBitmap[],
    delays: number[],
    notice?: string,
  ) {
    super()
    let t = 0
    this.frameTimes = delays.map((d) => {
      const start = t
      t += d / 1000
      return start
    })
    this.duration = t
    this.notice = notice
  }
  private indexAt(t: number): number {
    const times = this.frameTimes
    let lo = 0
    let hi = times.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (times[mid]! <= t) lo = mid
      else hi = mid - 1
    }
    return lo
  }
  protected override frameKey(t: number) {
    return this.indexAt(t)
  }
  protected drawAt(ctx: CanvasRenderingContext2D, dw: number, dh: number, t: number) {
    const frame = this.frames[this.indexAt(t)]
    if (frame) ctx.drawImage(frame, 0, 0, dw, dh)
  }
  override dispose() {
    super.dispose()
    for (const f of this.frames) f.close()
    this.frames = []
  }
}

class DemoSource extends ClockSource {
  readonly kind = 'demo' as const
  readonly name = 'Demo scene'
  readonly width = DEMO_WIDTH
  readonly height = DEMO_HEIGHT
  readonly duration = DEMO_DURATION
  private canvas = document.createElement('canvas')
  private cctx: CanvasRenderingContext2D
  constructor() {
    super()
    this.canvas.width = DEMO_WIDTH
    this.canvas.height = DEMO_HEIGHT
    this.cctx = this.canvas.getContext('2d')!
  }
  protected drawAt(ctx: CanvasRenderingContext2D, dw: number, dh: number, t: number) {
    drawDemoScene(this.cctx, t)
    ctx.drawImage(this.canvas, 0, 0, dw, dh)
  }
}

export function createDemoSource(): FrameSource {
  return new DemoSource()
}

// ------------------------------------------------- still picture with a clock

/** Subscribers hear about a playing still at about 30 frames a second: its look may react to the sound, its pixels never change. */
export const STILL_EMIT_MS = 30

/** Position after playing `elapsed` seconds from `from` in a clip of `duration` seconds: wraps when `loop`, else stops at the end. Pure. */
export function clockTime(from: number, elapsed: number, duration: number, loop: boolean): number {
  if (!(duration > 0)) return 0
  const t = Math.max(0, Number.isFinite(from) ? from : 0) + Math.max(0, Number.isFinite(elapsed) ? elapsed : 0)
  if (t < duration) return t
  return loop ? t % duration : duration
}
/** True when playing `elapsed` seconds from `from` reaches the end of a `duration` clip. Pure. */
export function clockEnded(from: number, elapsed: number, duration: number): boolean {
  return duration > 0 && Math.max(0, from) + Math.max(0, elapsed) >= duration
}
/** A playhead position kept inside [0, duration]. Pure. */
export function clampClock(t: number, duration: number): number {
  return Math.min(Math.max(0, Number.isFinite(t) ? t : 0), Math.max(0, duration))
}

/**
 * A still picture that has a length: it plays, pauses and seeks like a clip (the look can react to the sound over time),
 * while the picture itself never changes. The length is settable (it follows the audio on the timeline). Time is a pure
 * function of when playing started (no accumulated steps); frame callbacks come from requestAnimationFrame, only
 * while playing, throttled to STILL_EMIT_MS. No readers, no scan and no audio: seeking is instant.
 */
export class StillClipSource implements FrameSource {
  readonly isAnimated = true
  silent = false
  private len: number
  private pos = 0
  private isPlaying = false
  private loop = true
  /** Where playing started from, and when (performance.now()). */
  private from = 0
  private startedAt = 0
  private raf = 0
  private lastEmit = 0
  private listeners = new Set<() => void>()
  private once: (() => void) | null = null
  private released = false
  private disposed = false

  constructor(readonly inner: FrameSource, duration: number) {
    this.len = duration > 0 && Number.isFinite(duration) ? duration : 1
  }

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
  get notice() {
    return this.inner.notice
  }
  get live() {
    return this.inner.live
  }
  /** The picture is the same at every moment, so the converter reads its pixels once (see Converter.convert). */
  get frameId() {
    return this.inner.frameId
  }
  get time() {
    return this.pos
  }
  get playing() {
    return this.isPlaying
  }
  get duration() {
    return this.len
  }
  /** Changes the length; the position is kept, or moved to the end when it is past it. Subscribers are told. */
  set duration(v: number) {
    if (!(v > 0) || !Number.isFinite(v) || v === this.len) return
    this.len = v
    if (this.pos > v) this.pos = v
    // The playing position is a function of the anchor: start again from where the clock is.
    if (this.isPlaying) this.anchor()
    this.emit(true)
  }

  private anchor() {
    this.from = this.pos
    this.startedAt = performance.now()
  }
  private emit(force = false) {
    if (this.silent) return
    if (!force) {
      const now = performance.now()
      if (now - this.lastEmit < STILL_EMIT_MS) return
      this.lastEmit = now
    } else {
      this.lastEmit = performance.now()
    }
    for (const cb of [...this.listeners]) cb()
  }

  private tick = (now: number) => {
    this.raf = 0
    if (!this.isPlaying || this.released) return
    const elapsed = (now - this.startedAt) / 1000
    const ended = !this.loop && clockEnded(this.from, elapsed, this.len)
    this.pos = clockTime(this.from, elapsed, this.len, this.loop)
    if (ended) {
      this.isPlaying = false
      this.emit(true)
      const done = this.once
      this.once = null
      done?.()
      return
    }
    // A wrapped position becomes the new anchor so the arithmetic stays small (and a later duration change is exact).
    if (this.from + Math.max(0, elapsed) >= this.len) {
      this.from = this.pos
      this.startedAt = now
    }
    this.emit()
    this.raf = requestAnimationFrame(this.tick)
  }

  play() {
    if (this.isPlaying || this.released || this.disposed) return
    if (this.pos >= this.len - 1e-3) this.pos = 0
    this.isPlaying = true
    this.anchor()
    this.raf = requestAnimationFrame(this.tick)
    this.emit(true)
  }
  pause() {
    const was = this.isPlaying
    this.isPlaying = false
    cancelAnimationFrame(this.raf)
    this.raf = 0
    if (was && !this.disposed) this.emit(true)
  }
  async seek(t: number) {
    this.pos = clampClock(t, this.len)
    if (this.isPlaying) this.anchor()
    this.emit(true)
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
      if (signal?.aborted || this.released) return finish()
      this.once = finish
      signal?.addEventListener('abort', onAbort, { once: true })
      // A hidden tab reports no animation frames; the clip's length is the fallback.
      timer = window.setTimeout(() => {
        this.pause()
        finish()
      }, this.len * 1000 + 2000)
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

  /** The app replaced this clock (the picture lost its length, or another file came): stops it, the picture lives on. */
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
    this.inner.dispose()
  }
}

// -------------------------------------------------------------------- video

class VideoSource implements FrameSource {
  readonly kind = 'video' as const
  readonly isAnimated = true
  readonly width: number
  readonly height: number
  readonly duration: number
  private listeners = new Set<() => void>()
  private rvfcId = 0
  private rafId = 0
  private disposed = false
  private hasRvfc: boolean

  constructor(readonly name: string, private video: HTMLVideoElement, private url: string) {
    this.width = video.videoWidth
    this.height = video.videoHeight
    this.duration = Number.isFinite(video.duration) ? video.duration : 0
    this.hasRvfc = 'requestVideoFrameCallback' in video
    video.addEventListener('seeked', this.emit)
    // Play and pause (from any cause) are told to subscribers too, so the audio player and the controls follow them.
    video.addEventListener('play', this.emit)
    video.addEventListener('pause', this.emit)
    this.schedule()
  }
  get time() {
    return this.video.currentTime
  }
  get playing() {
    return !this.video.paused && !this.video.ended
  }
  get frameId(): number | undefined {
    const v = this.video
    return v.paused && !v.seeking && v.readyState >= 2 ? v.currentTime : undefined
  }
  silent = false
  private emit = () => {
    if (this.silent) return
    for (const cb of [...this.listeners]) cb()
  }
  private schedule() {
    if (this.disposed) return
    if (this.hasRvfc) {
      this.rvfcId = this.video.requestVideoFrameCallback(() => {
        this.emit()
        this.schedule()
      })
    } else {
      this.rafId = requestAnimationFrame(() => {
        if (this.playing) this.emit()
        this.schedule()
      })
    }
  }
  play() {
    void this.video.play().catch(() => {})
  }
  pause() {
    this.video.pause()
  }
  /** Seeks still waiting for the video; released when the source is disposed (nothing would finish them). */
  private pendingSeeks = new Set<() => void>()
  seek(t: number) {
    const v = this.video
    return new Promise<void>((resolve) => {
      if (this.disposed) return resolve()
      const target = Math.min(Math.max(0, t), this.duration)
      if (Math.abs(v.currentTime - target) < 1e-3 && v.readyState >= 2) return resolve()
      const done = () => {
        v.removeEventListener('seeked', done)
        v.removeEventListener('error', done)
        this.pendingSeeks.delete(done)
        resolve()
      }
      this.pendingSeeks.add(done)
      v.addEventListener('seeked', done)
      v.addEventListener('error', done)
      v.currentTime = target
    })
  }
  async playOnce(signal?: AbortSignal) {
    const v = this.video
    v.loop = false
    v.pause()
    await this.seek(0)
    await new Promise<void>((resolve) => {
      const finish = () => {
        v.removeEventListener('ended', finish)
        resolve()
      }
      v.addEventListener('ended', finish)
      signal?.addEventListener('abort', () => {
        v.pause()
        finish()
      }, { once: true })
      if (signal?.aborted) return finish()
      void v.play().catch(finish)
    })
    v.loop = true
  }
  draw(ctx: CanvasRenderingContext2D, dw: number, dh: number) {
    if (this.video.readyState >= 2) ctx.drawImage(this.video, 0, 0, dw, dh)
  }
  subscribe(cb: () => void) {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }
  scan(rate: number, onFrame: (mediaTime: number) => void, signal?: AbortSignal): FrameScan | null {
    if (!this.hasRvfc) return null
    const v = this.video
    let held = false
    let finished = false
    let id = 0
    let watch = 0
    let lastSeen = 0
    let finish!: () => void
    const done = new Promise<void>((r) => (finish = r))
    const stop = () => {
      if (finished) return
      finished = true
      v.cancelVideoFrameCallback(id)
      clearInterval(watch)
      v.removeEventListener('ended', stop)
      signal?.removeEventListener('abort', stop)
      v.pause()
      v.playbackRate = 1
      v.loop = true
      finish()
    }
    const frame: VideoFrameRequestCallback = (_now, meta) => {
      if (finished) return
      lastSeen = performance.now()
      onFrame(meta.mediaTime)
      if (!finished) id = v.requestVideoFrameCallback(frame)
    }
    v.addEventListener('ended', stop)
    signal?.addEventListener('abort', stop, { once: true })
    v.loop = false
    v.pause()
    void this.seek(0).then(() => {
      if (finished) return
      v.playbackRate = rate
      lastSeen = performance.now()
      id = v.requestVideoFrameCallback(frame)
      // A hidden tab plays on but reports no frames; give up quickly so seeking can take over.
      watch = window.setInterval(() => {
        if (!held && performance.now() - lastSeen > SCAN_STALL_MS) stop()
      }, 100)
      void v.play().catch(stop)
    })
    return {
      done,
      stop,
      pause() {
        if (finished || held) return
        held = true
        v.pause()
      },
      resume() {
        if (finished || !held) return
        held = false
        lastSeen = performance.now()
        void v.play().catch(stop)
      },
    }
  }
  private audioTask: Promise<AudioBuffer | null> | null = null
  audio(): Promise<AudioBuffer | null> {
    // Decoded once per file; exports ask again every time.
    this.audioTask ??= (async () => {
      try {
        if (typeof OfflineAudioContext === 'undefined') return null
        // The size is checked on the Blob (no copy) so a huge file is never read into memory just to be refused.
        const blob = await (await fetch(this.url)).blob()
        if (blob.size > MAX_AUDIO_FILE || this.duration > MAX_AUDIO_SECONDS) return null
        const data = await blob.arrayBuffer()
        // decodeAudioData resamples to the context's rate; the length of the context does not matter.
        return await new OfflineAudioContext(2, 1, AUDIO_RATE).decodeAudioData(data)
      } catch {
        return null // no audio track, or a codec the browser cannot decode
      }
    })()
    return this.audioTask
  }
  releaseAudio() {
    this.audioTask = null
  }
  async openReader(): Promise<FrameReader> {
    const v = document.createElement('video')
    v.muted = true
    v.playsInline = true
    v.preload = 'auto'
    v.style.cssText = this.video.style.cssText
    document.body.appendChild(v)
    const close = () => {
      v.removeAttribute('src')
      v.load()
      v.remove()
    }
    v.src = this.url
    try {
      await new Promise<void>((resolve, reject) => {
        v.addEventListener('loadeddata', () => resolve(), { once: true })
        v.addEventListener('error', () => reject(new SourceError('The video could not be opened again.')), { once: true })
      })
    } catch (e) {
      close()
      throw e
    }
    const duration = this.duration
    return {
      seek: (t) =>
        new Promise<void>((resolve) => {
          const target = Math.min(Math.max(0, t), duration)
          if (Math.abs(v.currentTime - target) < 1e-3 && v.readyState >= 2) return resolve()
          const done = () => {
            v.removeEventListener('seeked', done)
            v.removeEventListener('error', done)
            resolve()
          }
          v.addEventListener('seeked', done)
          v.addEventListener('error', done)
          v.currentTime = target
        }),
      draw: (ctx, dw, dh) => {
        if (v.readyState >= 2) ctx.drawImage(v, 0, 0, dw, dh)
      },
      close,
    }
  }
  dispose() {
    this.disposed = true
    for (const done of [...this.pendingSeeks]) done()
    if (this.hasRvfc) this.video.cancelVideoFrameCallback(this.rvfcId)
    cancelAnimationFrame(this.rafId)
    this.video.removeEventListener('seeked', this.emit)
    this.video.removeEventListener('play', this.emit)
    this.video.removeEventListener('pause', this.emit)
    this.video.pause()
    this.video.removeAttribute('src')
    this.video.load()
    this.video.remove()
    URL.revokeObjectURL(this.url)
    this.listeners.clear()
  }
}

async function loadVideo(file: File): Promise<FrameSource> {
  if (file.size > MAX_VIDEO_FILE) throw new SourceError('The video is too large (1 GB at most).')
  const url = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.muted = true
  video.loop = true
  video.playsInline = true
  video.preload = 'auto'
  video.setAttribute('muted', '')
  video.setAttribute('playsinline', '')
  video.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none'
  document.body.appendChild(video)
  video.src = url
  try {
    await new Promise<void>((resolve, reject) => {
      video.addEventListener('loadeddata', () => resolve(), { once: true })
      video.addEventListener('error', () => reject(new SourceError('The video could not be decoded; this browser may not support the format.')), { once: true })
    })
    if (!video.videoWidth || !video.videoHeight) throw new SourceError('The video has no picture frames.')
    // MediaRecorder WebM files report Infinity until the browser has scanned to the end.
    if (!Number.isFinite(video.duration)) {
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 4000)
        video.addEventListener('durationchange', () => { clearTimeout(t); resolve() }, { once: true })
        video.currentTime = 1e101
      })
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 4000)
        video.addEventListener('seeked', () => { clearTimeout(t); resolve() }, { once: true })
        video.currentTime = 0
      })
      if (!Number.isFinite(video.duration) || !video.duration) throw new SourceError('The length of this video could not be read.')
    }
    if (video.videoWidth * video.videoHeight > MAX_VIDEO_PIXELS) throw new SourceError('The video resolution is too high (4K at most).')
    const src = new VideoSource(file.name, video, url)
    void video.play().catch(() => {})
    return src
  } catch (e) {
    video.remove()
    URL.revokeObjectURL(url)
    throw e
  }
}

// ---------------------------------------------------------------------- GIF

interface DecoderLike {
  tracks: { ready: Promise<void>; selectedTrack?: { frameCount: number } }
  decode(o: { frameIndex: number; completeFramesOnly?: boolean }): Promise<{ image: VideoFrame }>
  close(): void
}
type DecoderCtor = (new (init: { data: ArrayBuffer; type: string }) => DecoderLike) & {
  isTypeSupported(type: string): Promise<boolean>
}

function getImageDecoder(): DecoderCtor | undefined {
  if (decoderDisabled()) return undefined
  return (globalThis as unknown as { ImageDecoder?: DecoderCtor }).ImageDecoder
}

function normalizeDelay(ms: number): number {
  return !ms || ms < 20 ? 100 : ms
}

/** Decode animated GIF/WebP/AVIF with WebCodecs. Returns null when it is a still or unsupported. */
async function decodeWithImageDecoder(file: File, buf: ArrayBuffer, type: string): Promise<GifSource | null> {
  const Ctor = getImageDecoder()
  if (!Ctor) return null
  if (!(await Ctor.isTypeSupported(type))) return null
  const decoder = new Ctor({ data: buf, type })
  try {
    await decoder.tracks.ready
    const count = decoder.tracks.selectedTrack?.frameCount ?? 0
    if (count < 2) return null
    const total = Math.min(count, MAX_GIF_FRAMES)
    const first = await decoder.decode({ frameIndex: 0, completeFramesOnly: true })
    const sw = first.image.displayWidth
    const sh = first.image.displayHeight
    first.image.close()
    let [w, h] = fit(sw, sh, MAX_ANIM_SIDE)
    while (w * h * 4 * total > MAX_ANIM_BYTES && w > 160) {
      w = Math.round(w * 0.85)
      h = Math.round(h * 0.85)
    }
    const frames: ImageBitmap[] = []
    const delays: number[] = []
    for (let i = 0; i < total; i++) {
      const { image } = await decoder.decode({ frameIndex: i, completeFramesOnly: true })
      delays.push(normalizeDelay((image.duration ?? 0) / 1000))
      frames.push(await createImageBitmap(image, { resizeWidth: w, resizeHeight: h, resizeQuality: 'medium' }))
      image.close()
    }
    const notice = count > total ? `The animation has ${count} frames; the first ${total} are used.` : undefined
    return new GifSource(file.name, w, h, frames, delays, notice)
  } finally {
    decoder.close()
  }
}

/** Pure JS GIF decode with correct disposal handling (gifuct-js + canvas compositing). */
async function decodeWithGifuct(file: File, buf: ArrayBuffer): Promise<GifSource | null> {
  const { parseGIF, decompressFrame } = await import('gifuct-js')
  const gif = parseGIF(buf)
  // Only the frames that are used get an RGBA patch (extension blocks have no image).
  const images = gif.frames.filter((f) => 'image' in f && f.image)
  if (images.length < 2) return null
  const total = Math.min(images.length, MAX_GIF_FRAMES)
  const raw = images.slice(0, total).map((f) => decompressFrame(f as Parameters<typeof decompressFrame>[0], gif.gct, true))
  const gw = gif.lsd.width
  const gh = gif.lsd.height
  let [w, h] = fit(gw, gh, MAX_ANIM_SIDE)
  while (w * h * 4 * total > MAX_ANIM_BYTES && w > 160) {
    w = Math.round(w * 0.85)
    h = Math.round(h * 0.85)
  }
  const comp = document.createElement('canvas')
  comp.width = gw
  comp.height = gh
  const cctx = comp.getContext('2d', { willReadFrequently: true })!
  const patchCanvas = document.createElement('canvas')
  const pctx = patchCanvas.getContext('2d')!
  let saved: ImageData | null = null
  let prev: (typeof raw)[number] | null = null
  const frames: ImageBitmap[] = []
  const delays: number[] = []
  for (let i = 0; i < total; i++) {
    const f = raw[i]!
    // Apply the disposal of the previous frame before drawing this one.
    if (prev) {
      if (prev.disposalType === 2) {
        cctx.clearRect(prev.dims.left, prev.dims.top, prev.dims.width, prev.dims.height)
      } else if (prev.disposalType === 3 && saved) {
        cctx.putImageData(saved, 0, 0)
      }
    }
    saved = f.disposalType === 3 ? cctx.getImageData(0, 0, gw, gh) : null
    patchCanvas.width = f.dims.width
    patchCanvas.height = f.dims.height
    pctx.putImageData(new ImageData(new Uint8ClampedArray(f.patch), f.dims.width, f.dims.height), 0, 0)
    cctx.drawImage(patchCanvas, f.dims.left, f.dims.top)
    frames.push(await createImageBitmap(comp, { resizeWidth: w, resizeHeight: h, resizeQuality: 'medium' }))
    delays.push(normalizeDelay(f.delay))
    prev = f
    if (i % 20 === 19) await new Promise((r) => setTimeout(r))
  }
  const notice = images.length > total ? `The GIF has ${images.length} frames; the first ${total} are used.` : undefined
  return new GifSource(file.name, w, h, frames, delays, notice)
}

async function loadStill(file: File): Promise<FrameSource> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new SourceError('The image could not be decoded; the file is damaged or the format is not supported.')
  }
  const grid = GRID_PICTURE.test(file.name)
  const [w, h] = fit(bitmap.width, bitmap.height, MAX_STILL_SIDE)
  if (w !== bitmap.width && !grid) {
    const small = await createImageBitmap(bitmap, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' })
    bitmap.close()
    bitmap = small
  }
  return new ImageSource(file.name, bitmap, grid)
}

async function loadAnimatedImage(file: File, type: string): Promise<FrameSource> {
  const buf = await file.arrayBuffer()
  let animated: GifSource | null = null
  try {
    animated = await decodeWithImageDecoder(file, buf, type)
  } catch {
    animated = null
  }
  if (!animated && type === 'image/gif') {
    try {
      animated = await decodeWithGifuct(file, buf)
    } catch {
      throw new SourceError('The GIF could not be decoded; the file may be damaged.')
    }
  }
  return animated ?? (await loadStill(file))
}

/** Detects the type of the file and decodes it. Throws SourceError with a user-facing message. */
export async function loadSource(file: File): Promise<FrameSource> {
  const type = file.type
  const kind = mediaKind(file)
  if (kind === 'video') return loadVideo(file)
  if (kind === 'gif') return loadAnimatedImage(file, 'image/gif')
  if (type === 'image/webp' || type === 'image/avif' || type === 'image/apng' || type === 'image/png') {
    // Animated WebP/AVIF/APNG are routed through ImageDecoder when it exists; stills fall back.
    if (type !== 'image/png') return loadAnimatedImage(file, type)
    return loadStill(file)
  }
  if (kind === 'image') return loadStill(file)
  throw new SourceError('This file type is not supported. Load an image, GIF or video.')
}
