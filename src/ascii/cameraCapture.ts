// Camera capture: stills and clips of the original (mirrored) camera picture, not of the ASCII
// render. A clip is encoded with WebCodecs and muxed to MP4 in memory; it is handed back as a File
// that the app opens like any other video, so trim, looks and every export work on it.
// Framework-free. Nothing here touches the network.

import type { ArrayBufferTarget, Muxer } from 'mp4-muxer'
import { pickEncoder } from './export'
import type { FrameSource } from './source'

/** Hard limit of one recording. */
export const MAX_RECORD_MS = 120_000
/** Shorter recordings are discarded. */
export const MIN_RECORD_MS = 300
const FPS = 30
const MIN_GAP_US = 1e6 / FPS - 3000
const KEYFRAME_US = 900_000
const MAX_SIDE = 1280
/** Frames waiting in the encoder beyond this are dropped instead of queued. */
const MAX_QUEUE = 4

/** `2026-12-09-141530`, in local time. */
export function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/** Whether this browser can encode video at all (cached). Photos do not need it. */
let support: Promise<boolean> | null = null
export function canRecordCamera(): Promise<boolean> {
  support ??= (async () => {
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return false
    try {
      return !!(await pickEncoder(1280, 720, 4e6, true))
    } catch {
      return false
    }
  })()
  return support
}

/** The current frame of `source` at its own size, mirrored as the camera draws it, as a PNG file. */
export function snapshot(source: FrameSource, when = new Date()): { canvas: HTMLCanvasElement; file: Promise<File> } {
  const canvas = document.createElement('canvas')
  canvas.width = source.width
  canvas.height = source.height
  source.draw(canvas.getContext('2d')!, canvas.width, canvas.height)
  const name = `camera-${stamp(when)}.png`
  const lastModified = when.getTime()
  const file = new Promise<File>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(new File([b], name, { type: 'image/png', lastModified })) : reject(new Error('The picture could not be encoded.'))), 'image/png')
  })
  return { canvas, file }
}

/** What a recorder reads: the camera itself, or the preview canvas wrapped to look like a source. */
export type RecordSource = Pick<FrameSource, 'width' | 'height' | 'playing' | 'notice' | 'draw' | 'subscribe'>

export type RecorderStop = 'limit' | 'ended' | 'error'

export interface RecorderOptions {
  /** The recorder stopped by itself; call `finish()` or `cancel()`. */
  onAuto?: (reason: RecorderStop) => void
  maxMs?: number
}

export class CameraRecorder {
  private canvas: HTMLCanvasElement | null = document.createElement('canvas')
  private ctx: CanvasRenderingContext2D
  private encoder: VideoEncoder | null
  private muxer: Muxer<ArrayBufferTarget> | null
  private target: ArrayBufferTarget
  private unsub: (() => void) | null
  private timer = 0
  private t0 = performance.now()
  private lastUs = -1e9
  private lastKeyUs = -1e9
  private firstFrame = false
  private frames = 0
  private failure: unknown = null
  private done = false
  private auto = false
  /** Wall times of the first and last accepted frame, to report the clip length. */
  private firstUs = 0
  private endUs = 0

  private constructor(private source: RecordSource, private opts: RecorderOptions, picked: NonNullable<Awaited<ReturnType<typeof pickEncoder>>>, w: number, h: number, mux: typeof import('mp4-muxer')) {
    this.target = new mux.ArrayBufferTarget()
    this.canvas!.width = w
    this.canvas!.height = h
    this.ctx = this.canvas!.getContext('2d', { alpha: false })!
    this.muxer = new mux.Muxer({
      target: this.target,
      video: { codec: picked.mux, width: w, height: h, frameRate: FPS },
      fastStart: 'in-memory',
      // The first frame arrives some milliseconds after the start; shift instead of leaving a gap.
      firstTimestampBehavior: 'offset',
    })
    this.encoder = new VideoEncoder({
      output: (chunk, meta) => {
        try {
          this.muxer?.addVideoChunk(chunk, meta)
        } catch (e) {
          this.fail(e)
        }
      },
      error: (e) => this.fail(e),
    })
    this.encoder.configure(picked.config)
    this.unsub = source.subscribe(this.onFrame)
    this.timer = window.setTimeout(() => this.stopBy('limit'), opts.maxMs ?? MAX_RECORD_MS)
    this.onFrame()
  }

  /** Null when no codec is available for this picture size. Rejects only on unexpected errors. */
  static async start(source: RecordSource, opts: RecorderOptions = {}): Promise<CameraRecorder | null> {
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null
    const k = Math.min(1, MAX_SIDE / Math.max(source.width, source.height))
    const w = Math.max(2, Math.round(source.width * k) & ~1)
    const h = Math.max(2, Math.round(source.height * k) & ~1)
    const bitrate = Math.round(Math.min(16e6, Math.max(4e6, w * h * FPS * 0.2)))
    const picked = await pickEncoder(w, h, bitrate, true)
    if (!picked) return null
    // The muxer is its own chunk, fetched when the first recording starts.
    return new CameraRecorder(source, opts, picked, w, h, await import('mp4-muxer'))
  }

  /** Milliseconds since the recording started. */
  get elapsedMs(): number {
    return performance.now() - this.t0
  }
  get frameCount(): number {
    return this.frames
  }

  private fail(e: unknown) {
    if (this.failure || this.done) return
    this.failure = e
    this.stopBy('error')
  }

  private stopBy(reason: RecorderStop) {
    if (this.done || this.auto) return
    this.auto = true
    this.opts.onAuto?.(reason)
  }

  private onFrame = () => {
    if (this.done || !this.encoder || !this.canvas) return
    // A camera that stopped by itself keeps its last frame; that is the end of the recording.
    if (this.source.notice) {
      this.stopBy('ended')
      return
    }
    // A frozen picture delivers no new frames (pause and play events also call this).
    if (!this.source.playing) return
    const us = Math.round((performance.now() - this.t0) * 1000)
    if (us - this.lastUs < MIN_GAP_US) return
    if (this.encoder.encodeQueueSize > MAX_QUEUE) return // the encoder is behind: drop this frame
    try {
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
      this.source.draw(this.ctx, this.canvas.width, this.canvas.height)
      const frame = new VideoFrame(this.canvas, { timestamp: us, duration: Math.round(1e6 / FPS) })
      const key = !this.firstFrame || us - this.lastKeyUs >= KEYFRAME_US
      try {
        this.encoder.encode(frame, { keyFrame: key })
      } finally {
        frame.close()
      }
      if (key) this.lastKeyUs = us
      if (!this.firstFrame) this.firstUs = us
      this.firstFrame = true
      this.lastUs = us
      this.endUs = us
      this.frames++
    } catch (e) {
      this.fail(e)
    }
  }

  private release() {
    this.done = true
    clearTimeout(this.timer)
    this.unsub?.()
    this.unsub = null
    try {
      if (this.encoder && this.encoder.state !== 'closed') this.encoder.close()
    } catch {
      /* already closed */
    }
    this.encoder = null
    this.muxer = null
    if (this.canvas) {
      this.canvas.width = 0
      this.canvas.height = 0
    }
    this.canvas = null
  }

  /** Throws away the recording and releases the encoder and the canvas. Safe to call at any time. */
  cancel() {
    this.release()
  }

  /**
   * Ends the recording and builds the file. Resolves null when it was too short to keep (and
   * releases everything); throws when encoding failed.
   */
  async finish(): Promise<{ file: File; seconds: number } | null> {
    if (this.done) return null
    // One last frame so the clip ends where the user pressed Stop.
    this.onFrame()
    const encoder = this.encoder!
    const muxer = this.muxer!
    const frames = this.frames
    const seconds = (this.endUs - this.firstUs) / 1e6 + 1 / FPS
    const failure = () => this.failure
    clearTimeout(this.timer)
    this.unsub?.()
    this.unsub = null
    try {
      if (!failure()) await encoder.flush()
      if (failure()) throw failure()
      if (frames < 2 || (this.endUs - this.firstUs) / 1000 < MIN_RECORD_MS) return null
      muxer.finalize()
      const file = new File([this.target.buffer], `camera-${stamp()}.mp4`, { type: 'video/mp4', lastModified: Date.now() })
      return { file, seconds }
    } finally {
      this.release()
    }
  }
}
