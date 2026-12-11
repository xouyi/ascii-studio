// Per-project edits of the picture: a crop (a size preset's aspect ratio or a free rectangle) and, for animations, a trim range. Both are
// wrappers around FrameSource, so the converter, the preview and every exporter see an ordinary
// source that simply is the cropped / trimmed clip. Framework-free.

import type { FrameReader, FrameScan, FrameSource } from './source'
import { cleanStillLength } from './audio/clips'
import { cloneSequence, sanitizeSequence, type SequenceSpec } from './sequenceTimeline'
import { migrateRatio, presetOf, type SizePresetId } from './frames'
import { LoopSource, MAX_LOOP_SECONDS, cleanLoop } from './loopSource'

/** `free` is any rectangle (CropSpec.w / h); a size preset id (see frames.ts) is the largest rectangle of that preset's ratio. */
export type CropRatio = 'original' | 'free' | SizePresetId

export interface CropSpec {
  ratio: CropRatio
  /**
   * Fixed ratios: where the crop sits inside the free space of the frame, 0 = left/top, 1 = right/bottom.
   * `free`: the left/top edge of the rectangle as a fraction of the source's width/height.
   */
  x: number
  y: number
  /** `free` only: size of the rectangle as a fraction of the source (1 when missing). Absent on every other ratio. */
  w?: number
  h?: number
}
export interface TrimSpec {
  /** Seconds on the original timeline. */
  start: number
  end: number
}
export interface EditSpec {
  crop: CropSpec
  trim: TrimSpec | null
  /**
   * A still picture with sound: how long it lasts, in seconds, when the user set it by hand. null = it follows the audio
   * (see stillLength). Always null on anything that is not a still image.
   */
  length: number | null
  /**
   * A single video or GIF: the length in seconds the project lasts when it is longer than the kept range; the picture then plays
   * the kept range again and again from its start until then (see loopSource.ts). null = no loop (also on records saved before this existed).
   */
  loop: number | null
  /**
   * A single video or GIF: while true (and the source can loop) `loop` follows the end of the last audio clip (the project is as long
   * as the sound) instead of a length set by hand. false = by hand, also on records saved before this existed.
   */
  loopAuto: boolean
  /**
   * Several pictures and clips in a row (see sequence.ts). Present only on a sequence project (2 or more clips): the
   * trim and length above are then null, each clip has its own. null on every other project and on records saved before this existed.
   */
  seq: SequenceSpec | null
}

/** Shortest trim range in seconds. */
export const MIN_TRIM = 0.1
const EPS = 1e-4

export function defaultEdit(): EditSpec {
  return { crop: { ratio: 'original', x: 0.5, y: 0.5 }, trim: null, length: null, loop: null, loopAuto: false, seq: null }
}
/** A plain copy (safe for IndexedDB, which cannot store reactive proxies). */
export function cloneEdit(e: EditSpec): EditSpec {
  return { crop: cloneCrop(e.crop), trim: e.trim ? { start: e.trim.start, end: e.trim.end } : null, length: e.length ?? null, loop: e.loop ?? null, loopAuto: e.loopAuto === true, seq: e.seq ? cloneSequence(e.seq) : null }
}
function cloneCrop(c: CropSpec): CropSpec {
  return c.ratio === 'free' ? { ratio: c.ratio, x: c.x, y: c.y, w: c.w, h: c.h } : { ratio: c.ratio, x: c.x, y: c.y }
}
/** A free crop that keeps the whole picture is no crop. */
function coversAll(c: CropSpec): boolean {
  return c.ratio === 'free' && (c.w ?? 1) >= 1 - EPS && (c.h ?? 1) >= 1 - EPS
}
export function isDefaultEdit(e: EditSpec): boolean {
  return (e.crop.ratio === 'original' || coversAll(e.crop)) && !e.trim && e.length == null && e.loop == null && !e.loopAuto && !e.seq
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** A crop made valid and stripped of fields its ratio does not use. Never mutates `c`. */
export function cleanCrop(c: CropSpec): CropSpec {
  // Old saves hold 1:1, 4:5, 9:16 or 16:9: they become the matching preset. Unknown values mean no crop.
  const ratio = (c.ratio === 'free' ? 'free' : (migrateRatio(c.ratio) ?? 'original')) as CropRatio
  const fin = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp01(v) : d)
  if (ratio === 'free') {
    const r = clampRect({ x: fin(c.x, 0), y: fin(c.y, 0), w: fin(c.w, 1), h: fin(c.h, 1) }, { w: MIN_CROP, h: MIN_CROP })
    return { ratio, x: r.x, y: r.y, w: r.w, h: r.h }
  }
  return { ratio, x: fin(c.x, 0.5), y: fin(c.y, 0.5) }
}

/** Validates stored or otherwise untrusted edit data. Returns null for nothing usable or nothing to apply. */
export function sanitizeEdit(raw: unknown): EditSpec | null {
  const r = raw as { crop?: Partial<CropSpec>; trim?: Partial<TrimSpec> | null; length?: unknown; loop?: unknown; loopAuto?: unknown; seq?: unknown } | null
  if (!r || typeof r !== 'object') return null
  const c = r.crop
  const t = r.trim
  let trim: TrimSpec | null = null
  if (t && typeof t.start === 'number' && typeof t.end === 'number' && Number.isFinite(t.start) && Number.isFinite(t.end)) {
    const start = Math.max(0, t.start)
    if (t.end - start >= MIN_TRIM - EPS) trim = { start, end: t.end }
  }
  // Records saved before stills had a length have no `length`: that reads as null (follows the audio).
  const spec: EditSpec = { crop: cleanCrop({ ratio: c?.ratio as CropRatio, x: c?.x as number, y: c?.y as number, w: c?.w, h: c?.h }), trim, length: cleanStillLength(r.length), loop: typeof r.loop === 'number' && Number.isFinite(r.loop) && r.loop > 0 ? Math.min(MAX_LOOP_SECONDS, r.loop) : null, loopAuto: r.loopAuto === true, seq: sanitizeSequence(r.seq) }
  if (spec.seq) {
    spec.trim = null
    spec.length = null
    spec.loop = null
    spec.loopAuto = false
  }
  return isDefaultEdit(spec) ? null : spec
}

// ------------------------------------------------------------------- crop geometry

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export function ratioValue(r: CropRatio): number | null {
  const p = presetOf(r)
  return p ? p.width / p.height : null
}

/** Smallest crop side, as a fraction of the source, and in pixels (whichever is larger). */
export const MIN_CROP = 0.05
export const MIN_CROP_PX = 4

/** The smallest free crop for a source of w x h pixels, as fractions of its sides. */
export function minCropSize(w: number, h: number): { w: number; h: number } {
  return { w: Math.min(1, Math.max(MIN_CROP, MIN_CROP_PX / Math.max(1, w))), h: Math.min(1, Math.max(MIN_CROP, MIN_CROP_PX / Math.max(1, h))) }
}

/** `r` (fractions of the picture) with its size within [min, 1] and its position inside the picture. */
export function clampRect(r: Rect, min: { w: number; h: number }): Rect {
  const w = clamp(Number.isFinite(r.w) ? r.w : 1, min.w, 1)
  const h = clamp(Number.isFinite(r.h) ? r.h : 1, min.h, 1)
  return { x: clamp(Number.isFinite(r.x) ? r.x : 0, 0, 1 - w), y: clamp(Number.isFinite(r.y) ? r.y : 0, 0, 1 - h), w, h }
}

/** The rectangle of a `free` crop as fractions of the picture (not yet checked against a source size). */
export function freeRect(c: CropSpec): Rect {
  return { x: c.x, y: c.y, w: c.w ?? 1, h: c.h ?? 1 }
}

/** A `free` crop for a rectangle given in source pixels. */
export function freeCropOf(w: number, h: number, r: Rect): CropSpec {
  return { ratio: 'free', x: r.x / w, y: r.y / h, w: r.w / w, h: r.h / h }
}

/**
 * The fixed-ratio crop that is the largest of its ratio and centred as closely as possible on the
 * centre of `r` (a rectangle in fractions of the picture), for switching from Free to a ratio.
 */
export function ratioCropAround(w: number, h: number, ratio: Exclude<CropRatio, 'original' | 'free'>, r: Rect): CropSpec {
  const size = cropRect(w, h, { ratio, x: 0.5, y: 0.5 })
  const place = (centre: number, total: number, side: number) => {
    const slack = total - side
    return slack > 0 ? clamp01((centre * total - side / 2) / slack) : 0.5
  }
  return { ratio, x: place(r.x + r.w / 2, w, size.w), y: place(r.y + r.h / 2, h, size.h) }
}

/** The crop rectangle in source pixels: a free one as given, or the largest one of the ratio placed by x/y. */
export function cropRect(w: number, h: number, c: CropSpec): Rect {
  if (c.ratio === 'free') {
    const min = minCropSize(w, h)
    const n = clampRect(freeRect(c), min)
    const minW = Math.min(w, Math.ceil(min.w * w - 1e-9))
    const minH = Math.min(h, Math.ceil(min.h * h - 1e-9))
    const cw = clamp(Math.round(n.w * w), minW, w)
    const ch = clamp(Math.round(n.h * h), minH, h)
    return { x: clamp(Math.round(n.x * w), 0, w - cw), y: clamp(Math.round(n.y * h), 0, h - ch), w: cw, h: ch }
  }
  const ratio = ratioValue(c.ratio)
  if (!ratio) return { x: 0, y: 0, w, h }
  let cw = w
  let ch = h
  if (w / h > ratio) cw = Math.max(1, Math.min(w, Math.round(h * ratio)))
  else ch = Math.max(1, Math.min(h, Math.round(w / ratio)))
  return { x: Math.round((w - cw) * clamp01(c.x)), y: Math.round((h - ch) * clamp01(c.y)), w: cw, h: ch }
}

/**
 * Moves the crop as if the picture were dragged by (dx, dy), given as fractions of the cropped
 * frame's size. Returns the new position, or the same one when the axis has no free space.
 */
export function panCrop(w: number, h: number, c: CropSpec, dx: number, dy: number): CropSpec {
  const r = cropRect(w, h, c)
  const slackX = w - r.w
  const slackY = h - r.h
  const x = slackX > 0 ? clamp01((r.x - dx * r.w) / slackX) : c.x
  const y = slackY > 0 ? clamp01((r.y - dy * r.h) / slackY) : c.y
  return { ratio: c.ratio, x, y }
}

// ------------------------------------------------- editing a free rectangle (all fractions of the picture)

export type CropHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
export const CROP_HANDLES: readonly CropHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

/**
 * Moves the edges `handle` stands on by (dx, dy). An edge stops at the opposite edge plus the
 * minimum size (it never crosses over) and at the picture's border.
 */
export function resizeRect(start: Rect, handle: CropHandle, dx: number, dy: number, min: { w: number; h: number }): Rect {
  const r = clampRect(start, min)
  let l = r.x
  let t = r.y
  let rt = r.x + r.w
  let b = r.y + r.h
  if (handle.includes('w')) l = clamp(l + dx, 0, rt - min.w)
  if (handle.includes('e')) rt = clamp(rt + dx, l + min.w, 1)
  if (handle.includes('n')) t = clamp(t + dy, 0, b - min.h)
  if (handle.includes('s')) b = clamp(b + dy, t + min.h, 1)
  return clampRect({ x: l, y: t, w: rt - l, h: b - t }, min)
}

/** Moves the whole rectangle, keeping it inside the picture. */
export function moveRect(start: Rect, dx: number, dy: number, min: { w: number; h: number }): Rect {
  const r = clampRect(start, min)
  return { ...r, x: clamp(r.x + dx, 0, 1 - r.w), y: clamp(r.y + dy, 0, 1 - r.h) }
}

/** The rectangle spanned by a pointer going from (ax, ay) to (px, py), at least the minimum size, inside the picture. */
export function drawRect(ax: number, ay: number, px: number, py: number, min: { w: number; h: number }): Rect {
  const span = (a: number, p: number, m: number): [number, number] => {
    const a1 = clamp01(a)
    const p1 = clamp01(p)
    let size = Math.abs(p1 - a1)
    let at = Math.min(a1, p1)
    if (size < m) {
      size = m
      at = p1 >= a1 ? a1 : a1 - m
    }
    return [clamp(at, 0, 1 - size), size]
  }
  const [x, w] = span(ax, px, min.w)
  const [y, h] = span(ay, py, min.h)
  return { x, y, w, h }
}

/** One arrow-key step on the rectangle itself (`move`) or on a handle. Returns the same rectangle for other keys. */
export function nudgeRect(start: Rect, target: CropHandle | 'move', key: string, step: number, min: { w: number; h: number }): Rect {
  const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0
  const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0
  if (!dx && !dy) return start
  return target === 'move' ? moveRect(start, dx, dy, min) : resizeRect(start, target, dx, dy, min)
}

// -------------------------------------------------------------------- fitting to a source

type Timeline = Pick<FrameSource, 'kind' | 'isAnimated' | 'live' | 'duration' | 'frameTimes'>

/** A still picture: the one source that can be given a clock (see StillClipSource). */
export function isStillImage(src: Pick<FrameSource, 'kind' | 'isAnimated' | 'live'>): boolean {
  return src.kind === 'image' && !src.isAnimated && !src.live
}

/** The edit made valid for a particular source: trim inside the clip, snapped to GIF frames; a length only on a still. */
export function fitEdit(spec: EditSpec | null | undefined, src: Timeline): EditSpec {
  const out = spec ? cloneEdit(spec) : defaultEdit()
  out.crop = cleanCrop(out.crop)
  // A sequence has a trim and a length per clip, not for the whole.
  out.trim = out.trim && !out.seq && src.isAnimated && !src.live ? fitTrim(out.trim, src) : null
  out.length = isStillImage(src) ? cleanStillLength(out.length) : null
  // A loop only on a single video or GIF, and only while it is longer than what is kept.
  out.loop = !out.seq && canLoop(src) ? cleanLoop(out.loop, out.trim ? out.trim.end - out.trim.start : src.duration) : null
  out.loopAuto = !out.seq && canLoop(src) && out.loopAuto === true
  return out
}

/** A single video or GIF can be looped to a longer length (not a still, a camera, the demo or a sequence). */
export function canLoop(src: Pick<FrameSource, 'kind' | 'isAnimated' | 'live' | 'duration'>): boolean {
  return (src.kind === 'video' || src.kind === 'gif') && src.isAnimated && !src.live && src.duration > 0
}

/** A trim range inside the clip (at least MIN_TRIM long, whole frames for GIFs), or null when it covers everything. */
export function fitTrim(t: TrimSpec, src: Pick<FrameSource, 'duration' | 'frameTimes'>): TrimSpec | null {
  const d = src.duration
  if (!(d > 0)) return null
  let start = Math.min(Math.max(0, t.start), d)
  let end = Math.min(Math.max(0, t.end), d)
  const times = src.frameTimes
  if (times && times.length) {
    const bounds = [...times, d]
    const near = (v: number, from: number[]) => from.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a))
    start = near(start, times)
    end = near(end, bounds)
    if (end <= start) {
      const next = bounds.find((b) => b > start + EPS)
      if (next !== undefined) end = next
      else start = times[times.length - 1]!
    }
  } else {
    if (end - start < MIN_TRIM) {
      if (start + MIN_TRIM <= d) end = start + MIN_TRIM
      else {
        end = d
        start = Math.max(0, d - MIN_TRIM)
      }
    }
  }
  if (start <= EPS && end >= d - EPS) return null
  if (end - start < Math.min(MIN_TRIM, d) - EPS && !(times && times.length)) return null
  return { start, end }
}

// ------------------------------------------------------------------------- wrappers

/** Draws `draw` (which paints a w x h picture) so that `rect` of it fills dw x dh. */
function drawCropped(
  rect: Rect,
  full: { width: number; height: number },
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  ctx: CanvasRenderingContext2D,
  dw: number,
  dh: number,
) {
  const kx = dw / rect.w
  const ky = dh / rect.h
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, dw, dh)
  ctx.clip()
  ctx.translate(-rect.x * kx, -rect.y * ky)
  draw(ctx, full.width * kx, full.height * ky)
  ctx.restore()
}

class CropSource implements FrameSource {
  readonly width: number
  readonly height: number
  scan?: FrameSource['scan']
  audio?: FrameSource['audio']
  openReader?: FrameSource['openReader']
  private disposed = false

  constructor(private inner: FrameSource, private rect: Rect) {
    this.width = rect.w
    this.height = rect.h
    const i = inner
    if (i.scan) this.scan = (rate, onFrame, signal): FrameScan | null => i.scan!(rate, onFrame, signal)
    if (i.audio) this.audio = () => i.audio!()
    if (i.openReader) {
      this.openReader = async (): Promise<FrameReader> => {
        const r = await i.openReader!()
        return {
          seek: (t) => r.seek(t),
          draw: (ctx, dw, dh) => drawCropped(this.rect, i, (c, w, h) => r.draw(c, w, h), ctx, dw, dh),
          close: () => r.close(),
        }
      }
    }
  }
  get kind() {
    return this.inner.kind
  }
  get name() {
    return this.inner.name
  }
  get isAnimated() {
    return this.inner.isAnimated
  }
  get duration() {
    return this.inner.duration
  }
  get time() {
    return this.inner.time
  }
  get playing() {
    return this.inner.playing
  }
  get frameTimes() {
    return this.inner.frameTimes
  }
  get notice() {
    return this.inner.notice
  }
  get live() {
    return this.inner.live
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
    return this.inner.seek(t)
  }
  playOnce(signal?: AbortSignal) {
    return this.inner.playOnce(signal)
  }
  subscribe(cb: () => void) {
    return this.inner.subscribe(cb)
  }
  draw(ctx: CanvasRenderingContext2D, dw: number, dh: number) {
    drawCropped(this.rect, this.inner, (c, w, h) => this.inner.draw(c, w, h), ctx, dw, dh)
  }
  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.inner.dispose()
  }
}

/** Never shorter than this inside a trimmed clip when seeking to its very end (stays on the last frame). */
const END_GUARD = 1e-3

class TrimSource implements FrameSource {
  readonly duration: number
  readonly frameTimes?: number[]
  audio?: FrameSource['audio']
  openReader?: FrameSource['openReader']
  /** No fast scan on a sub-range: the exporter falls back to its exact seek path. */
  readonly scan = undefined
  private firstFrame = 0
  private listeners = new Set<() => void>()
  private unsub: () => void
  private once: { finish: () => void } | null = null
  private disposed = false
  private audioTask: Promise<AudioBuffer | null> | null = null

  constructor(private inner: FrameSource, readonly start: number, readonly end: number) {
    this.duration = end - start
    const times = inner.frameTimes
    if (times) {
      const first = times.findIndex((t) => t >= start - EPS)
      this.firstFrame = Math.max(0, first)
      this.frameTimes = times.filter((t) => t >= start - EPS && t < end - EPS).map((t) => Math.max(0, t - start))
    }
    if (inner.audio) this.audio = () => this.slice()
    if (inner.openReader) {
      this.openReader = async (): Promise<FrameReader> => {
        const r = await inner.openReader!()
        return { seek: (t) => r.seek(this.absolute(t)), draw: (ctx, dw, dh) => r.draw(ctx, dw, dh), close: () => r.close() }
      }
    }
    this.unsub = inner.subscribe(this.onInner)
    // The playhead starts inside the range.
    if (this.outside(inner.time)) void inner.seek(start)
  }

  private outside(t: number) {
    return t >= this.end || t < this.start - 1e-3
  }
  /** Position on the inner timeline for a time in the range. */
  private absolute(t: number) {
    return this.start + Math.min(Math.max(0, t), Math.max(0, this.duration - END_GUARD)) + (this.frameTimes ? 1e-6 : 0)
  }

  /** Watches the inner source: playback that leaves the range loops back (or ends a playOnce). */
  private onInner = () => {
    if (this.disposed) return
    if ((this.inner.playing || this.once) && this.outside(this.inner.time)) {
      this.leftRange()
      return
    }
    if (this.inner.playing && !this.watchdog) this.arm()
    for (const cb of [...this.listeners]) cb()
  }
  private leftRange() {
    if (this.once) {
      this.inner.pause()
      this.once.finish()
    } else {
      void this.inner.seek(this.start).then(() => this.arm())
    }
  }
  /**
   * One timer for the end of the range, only while playing. Frame callbacks can be sparse (a
   * background tab, a slow decoder); this keeps the loop point exact regardless.
   */
  private watchdog = 0
  private arm() {
    clearTimeout(this.watchdog)
    this.watchdog = 0
    if (this.disposed || !(this.inner.playing || this.once)) return
    this.watchdog = window.setTimeout(this.guard, Math.max(5, (this.end - this.inner.time) * 1000 + 5))
  }
  private guard = () => {
    this.watchdog = 0
    if (this.disposed || !(this.inner.playing || this.once)) return
    if (this.outside(this.inner.time)) this.leftRange()
    else this.arm()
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
  get notice() {
    return this.inner.notice
  }
  get live() {
    return this.inner.live
  }
  get time() {
    return Math.min(Math.max(0, this.inner.time - this.start), this.duration)
  }
  get playing() {
    return this.inner.playing
  }
  get frameId(): number | undefined {
    const id = this.inner.frameId
    if (id === undefined) return undefined
    return id - (this.frameTimes ? this.firstFrame : this.start)
  }
  get silent() {
    return this.inner.silent
  }
  set silent(v: boolean | undefined) {
    this.inner.silent = v
  }

  play() {
    const i = this.inner
    if (this.outside(i.time)) {
      void i.seek(this.start).then(() => {
        if (this.disposed) return
        i.play()
        this.arm()
      })
    } else {
      i.play()
      this.arm()
    }
  }
  pause() {
    clearTimeout(this.watchdog)
    this.watchdog = 0
    this.inner.pause()
  }
  seek(t: number) {
    return this.inner.seek(this.absolute(t))
  }
  async playOnce(signal?: AbortSignal) {
    const i = this.inner
    i.pause()
    await i.seek(this.start)
    if (signal?.aborted || this.disposed) return
    await new Promise<void>((resolve) => {
      let timer = 0
      const done = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        this.once = null
        resolve()
      }
      const onAbort = () => {
        i.pause()
        done()
      }
      this.once = { finish: done }
      signal?.addEventListener('abort', onAbort, { once: true })
      // A hidden tab reports no frames; the clip's length is the fallback.
      timer = window.setTimeout(() => {
        i.pause()
        done()
      }, this.duration * 1000 + 2000)
      i.play()
      this.arm()
    })
  }
  draw(ctx: CanvasRenderingContext2D, dw: number, dh: number) {
    this.inner.draw(ctx, dw, dh)
  }
  subscribe(cb: () => void) {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  private slice(): Promise<AudioBuffer | null> {
    this.audioTask ??= (async () => {
      const buf = await this.inner.audio!()
      if (!buf) return null
      const rate = buf.sampleRate
      const s = Math.round(this.start * rate)
      const e = Math.min(buf.length, Math.round(this.end * rate))
      if (e <= s) return null
      if (s === 0 && e === buf.length) return buf
      const out = new AudioBuffer({ length: e - s, numberOfChannels: buf.numberOfChannels, sampleRate: rate })
      for (let c = 0; c < buf.numberOfChannels; c++) out.copyToChannel(buf.getChannelData(c).subarray(s, e), c)
      return out
    })()
    return this.audioTask
  }

  /** Stops watching the inner source (this wrapper was replaced by a new one); the inner source lives on. */
  release() {
    clearTimeout(this.watchdog)
    this.watchdog = 0
    this.unsub()
    this.listeners.clear()
  }
  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.release()
    this.once?.finish()
    this.inner.dispose()
  }
}

export interface EditedSource {
  /** What the rest of the app uses. The base source itself when there is nothing to apply. */
  top: FrameSource
  /** Detaches this wrapper chain from `base` without disposing it (call before replacing it). */
  release(): void
}

/**
 * Wraps `base` in the trim and crop of `spec` (already fitted with `fitEdit`). `clock` is a still picture's clock (a
 * StillClipSource around `base`, owned by the caller so it keeps playing across edits): the crop then goes on top of it.
 * Order: crop(clock(image)) or crop(loop(trim(video))); a still has no trim. `resume`: the timeline time a playing looped video continues from.
 */
export function applyEdit(base: FrameSource, spec: EditSpec, clock?: FrameSource | null, resume?: number): EditedSource {
  let top: FrameSource = clock ?? base
  let trim: TrimSource | null = null
  if (!clock && spec.trim && base.isAnimated && !base.live) {
    trim = new TrimSource(base, spec.trim.start, spec.trim.end)
    top = trim
  }
  let loop: LoopSource | null = null
  if (!clock && !spec.seq && spec.loop != null && canLoop(base) && top.duration > 0 && cleanLoop(spec.loop, top.duration) !== null) {
    loop = new LoopSource(top, spec.loop, resume)
    top = loop
  }
  const rect = cropRect(base.width, base.height, spec.crop)
  if (rect.w !== base.width || rect.h !== base.height) top = new CropSource(top, rect)
  return {
    top,
    release: () => {
      loop?.release()
      trim?.release()
    },
  }
}
