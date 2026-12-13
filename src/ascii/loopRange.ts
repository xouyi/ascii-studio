// The loop range (see useAudioTimeline): pure maths for adjusting it, and a source that shows just [start, end) of another one.
import type { FrameReader, FrameSource } from './source'

export const MIN_LOOP = 0.1
export interface TimeRange {
  start: number
  end: number
}

/** Moves one edge to `t`, clamped to the timeline and so the range never gets shorter than `min`. */
export function moveEdge(r: TimeRange, edge: 'start' | 'end', t: number, max: number, min = MIN_LOOP): TimeRange {
  return edge === 'start' ? { start: Math.max(0, Math.min(t, r.end - min)), end: r.end } : { start: r.start, end: Math.min(max, Math.max(t, r.start + min)) }
}
/** Shifts the whole range by `delta`, keeping its length and staying inside [0, max]. */
export function moveRange(r: TimeRange, delta: number, max: number): TimeRange {
  const d = Math.min(Math.max(delta, -r.start), max - r.end)
  return { start: r.start + d, end: r.end + d }
}
/** The frame start times that fall inside [start, end), as times from `start`. */
export function sliceTimes(times: readonly number[], start: number, end: number): number[] {
  return times.filter((t) => t >= start - 1e-3 && t < end - 1e-3).map((t) => Math.max(0, t - start))
}

/** `inner` seen from `start` to `end`: time 0 is `start`. Does not own `inner` (nothing to dispose). */
export class RangeSource implements FrameSource {
  readonly duration: number
  readonly frameTimes?: number[]
  readonly openReader?: FrameSource['openReader']
  /** No fast scan on a sub-range: the exporter seeks. */
  readonly scan = undefined
  constructor(private inner: FrameSource, readonly start: number, readonly end: number) {
    this.duration = end - start
    if (inner.frameTimes) this.frameTimes = sliceTimes(inner.frameTimes, start, end)
    if (inner.openReader) {
      this.openReader = async (): Promise<FrameReader> => {
        const r = await inner.openReader!()
        return { seek: (t) => r.seek(this.at(t)), draw: (ctx, dw, dh) => r.draw(ctx, dw, dh), close: () => r.close() }
      }
    }
  }
  // A hair past the frame's start so float error never lands on the frame before it.
  private at(t: number) {
    return this.start + t + (this.frameTimes ? 1e-6 : 0)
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
  get isAnimated() {
    return this.inner.isAnimated
  }
  get time() {
    return Math.max(0, this.inner.time - this.start)
  }
  get playing() {
    return this.inner.playing
  }
  get frameId() {
    return this.inner.frameId
  }
  get silent() {
    return this.inner.silent
  }
  set silent(v: boolean | undefined) {
    this.inner.silent = v
  }
  play() {
    this.inner.play()
  }
  pause() {
    this.inner.pause()
  }
  seek(t: number) {
    return this.inner.seek(this.at(t))
  }
  /** Plays from the start of the range until the end of it (or the end of the source). */
  async playOnce(signal?: AbortSignal) {
    await this.seek(0)
    this.inner.play()
    await new Promise<void>((resolve) => {
      const timer = setInterval(() => {
        if (this.inner.time >= this.end - 0.02 || !this.inner.playing || signal?.aborted) {
          clearInterval(timer)
          resolve()
        }
      }, 25)
    })
    this.inner.pause()
  }
  draw(ctx: CanvasRenderingContext2D, dw: number, dh: number) {
    this.inner.draw(ctx, dw, dh)
  }
  subscribe(cb: () => void) {
    return this.inner.subscribe(cb)
  }
  dispose() {}
}
