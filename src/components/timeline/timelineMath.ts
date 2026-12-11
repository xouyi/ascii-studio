// Pure maths of the timeline editor: no DOM, no Vue, nothing touched at module load (runs under Bun).
// Times are seconds, `pps` is pixels per second. Drag functions take the values at drag start plus the total
// pointer delta, so repeated application never accumulates rounding.
import { MIN_CLIP_DURATION } from '../../ascii/audio/types'

const EPS = 1e-9
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
const fin = (v: number, d = 0) => (Number.isFinite(v) ? v : d)

// ------------------------------------------------------------------ time <-> pixel

export const MAX_PPS = 400

export function timeToPx(t: number, pps: number): number {
  return t * pps
}
export function pxToTime(px: number, pps: number): number {
  return pps > 0 ? px / pps : 0
}
/** Pixels per second that fit `duration` into `width` px (0 when either is unknown). */
export function fitPps(width: number, duration: number): number {
  return width > 0 && duration > 0 ? width / duration : 0
}
/** Highest zoom multiplier (1 = fit) that keeps the scale at or under MAX_PPS (never below 1). */
export function maxZoom(fit: number): number {
  return fit > 0 ? Math.max(1, MAX_PPS / fit) : 1
}

// ------------------------------------------------------------------ ruler

const STEPS: readonly (readonly [major: number, minor: number])[] = [
  [0.1, 0.02], [0.2, 0.05], [0.5, 0.1], [1, 0.2], [2, 0.5], [5, 1], [10, 2], [15, 5], [30, 5], [60, 10],
  [120, 30], [300, 60], [600, 120], [900, 300], [1800, 300], [3600, 600],
]

/** Labelled (major) and small (minor) tick spacing in seconds: the first major step that is at least `minMajorPx` wide. */
export function tickSpacing(pps: number, minMajorPx = 70): { major: number; minor: number } {
  for (const [major, minor] of STEPS) if (major * pps >= minMajorPx) return { major, minor }
  const last = STEPS[STEPS.length - 1]!
  return { major: last[0], minor: last[1] }
}

export interface Tick {
  t: number
  major: boolean
}
/** Ticks inside [from, to] seconds (at most `limit`), computed by integer index so nothing drifts. */
export function ticksInRange(from: number, to: number, major: number, minor: number, limit = 2000): Tick[] {
  const out: Tick[] = []
  if (!(to >= from) || !(minor > 0) || !(major > 0)) return out
  const k = Math.max(1, Math.round(major / minor))
  const a = Math.max(0, Math.ceil(from / minor - EPS))
  const b = Math.floor(to / minor + EPS)
  for (let i = a; i <= b && out.length < limit; i++) out.push({ t: i * minor, major: i % k === 0 })
  return out
}

/** "m:ss" for whole-second spacing, "m:ss.d" when ticks are finer than a second (or `decimals` says so). */
export function formatTime(t: number, decimals = 0): string {
  const v = Math.max(0, fin(t))
  const f = 10 ** decimals
  const total = Math.floor(v * f + 1e-6) / f
  const m = Math.floor(total / 60)
  const s = total - m * 60
  const sec = decimals > 0 ? s.toFixed(decimals).padStart(decimals + 3, '0') : String(Math.floor(s)).padStart(2, '0')
  return `${m}:${sec}`
}
export function tickDecimals(major: number): number {
  return major < 1 ? 1 : 0
}

// ------------------------------------------------------------------ lanes

export interface Span {
  id: string
  start: number
  end: number
}

/**
 * Packs spans into as few lanes as needed (no two spans of a lane overlap). `prefer` (an earlier result) makes the
 * assignment stable: a span goes back to its old lane whenever that lane is free for it. Ties on start keep input order.
 */
export function assignLanes(spans: readonly Span[], prefer?: ReadonlyMap<string, number>): Map<string, number> {
  const order = spans.map((s, i) => ({ s, i })).sort((x, y) => x.s.start - y.s.start || x.i - y.i)
  const ends: number[] = []
  const out = new Map<string, number>()
  for (const { s } of order) {
    const want = prefer?.get(s.id)
    let lane = -1
    if (want !== undefined && want >= 0 && want < ends.length && ends[want]! <= s.start + EPS) lane = want
    else lane = ends.findIndex((e) => e <= s.start + EPS)
    if (lane < 0) lane = ends.length
    ends[lane] = s.end
    out.set(s.id, lane)
  }
  return out
}
export function laneCount(lanes: ReadonlyMap<string, number>): number {
  let n = 0
  for (const l of lanes.values()) n = Math.max(n, l + 1)
  return n
}

// ------------------------------------------------------------------ snapping

/** The nearest target within `threshold` seconds of `t`, or null. */
export function snapValue(t: number, targets: readonly number[], threshold: number): number | null {
  let best: number | null = null
  let bd = threshold + EPS
  for (const g of targets) {
    const d = Math.abs(g - t)
    if (d < bd) {
      bd = d
      best = g
    }
  }
  return best
}
/** Offset (s) to add so the span's start or end lands on a target; 0 when nothing is close. */
export function snapSpanDelta(start: number, end: number, targets: readonly number[], threshold: number): number {
  const a = snapValue(start, targets, threshold)
  const b = snapValue(end, targets, threshold)
  if (a === null && b === null) return 0
  if (b === null) return a! - start
  if (a === null) return b - end
  return Math.abs(a - start) <= Math.abs(b - end) ? a - start : b - end
}

export interface DragOpts {
  /** Snap targets in seconds (the caller leaves the dragged clip's own edges out). */
  targets?: readonly number[]
  /** Snap distance in seconds (pixels / pps). 0 or no targets disables snapping (Alt held). */
  threshold?: number
  /** Timeline length; 0 = unknown. */
  timelineEnd?: number
  /** Earliest start a clip may have (<= 0): minus the trim start of the video, so clips can sit on the cut-off part. Default 0. */
  minStart?: number
}

// ------------------------------------------------------------------ clip drags

export interface Geo {
  start: number
  offset: number
  duration: number
}

/** Moving: `start` at drag start + dt, snapped, then kept in [0, timelineEnd - MIN] (when the timeline is known). */
export function moveClip(orig: Pick<Geo, 'start' | 'duration'>, dt: number, o: DragOpts = {}): { start: number } {
  const lo = Math.min(0, o.minStart ?? 0)
  let start = Math.max(lo, orig.start + fin(dt))
  const thr = o.threshold ?? 0
  if (thr > 0 && o.targets?.length) start = Math.max(lo, start + snapSpanDelta(start, start + orig.duration, o.targets, thr))
  const end = o.timelineEnd ?? 0
  if (end > 0) start = Math.min(start, Math.max(lo, end - MIN_CLIP_DURATION))
  return { start }
}

/**
 * Dragging the left edge by dt: start, offset and duration change together so the audio stays where it is on the
 * timeline. Bounded: start >= 0, offset >= 0, duration >= MIN_CLIP_DURATION. (`audioLen` is not needed on this side.)
 */
export function trimLeft(orig: Geo, dt: number, o: DragOpts = {}): Geo {
  let d = fin(dt)
  const thr = o.threshold ?? 0
  if (thr > 0 && o.targets?.length) {
    const s = snapValue(orig.start + d, o.targets, thr)
    if (s !== null) d = s - orig.start
  }
  const lo = Math.max(-orig.offset, Math.min(0, o.minStart ?? 0) - orig.start)
  const hi = Math.max(lo, orig.duration - MIN_CLIP_DURATION)
  d = clamp(d, lo, hi)
  return { start: orig.start + d, offset: orig.offset + d, duration: orig.duration - d }
}

/** Dragging the right edge: only `duration` changes, within [MIN_CLIP_DURATION, audioLen - offset] (`audioLen` <= 0: unbounded). */
export function trimRight(orig: Geo, dt: number, audioLen: number, o: DragOpts = {}): { duration: number } {
  let end = orig.start + orig.duration + fin(dt)
  const thr = o.threshold ?? 0
  if (thr > 0 && o.targets?.length) {
    const s = snapValue(end, o.targets, thr)
    if (s !== null) end = s
  }
  const max = audioLen > 0 ? Math.max(MIN_CLIP_DURATION, audioLen - orig.offset) : Infinity
  return { duration: clamp(end - orig.start, MIN_CLIP_DURATION, max) }
}

/** A fade handle dragged by dt: the left handle grows with +dt, the right one with -dt. Result in [0, duration]. */
export function dragFade(orig: number, dt: number, duration: number, side: 'in' | 'out'): number {
  const v = orig + (side === 'in' ? fin(dt) : -fin(dt))
  const r = clamp(v, 0, Math.max(0, duration))
  return r < 0.005 ? 0 : r
}
/** Pixel offset of a fade handle from the clip edge it belongs to. */
export function fadeHandlePx(fade: number, pps: number, widthPx: number): number {
  return clamp(fade * pps, 0, Math.max(0, widthPx))
}

/** Keyboard nudge: start moved by `delta` seconds, kept >= 0 (and <= timelineEnd - MIN when known). */
export function nudgeStart(start: number, delta: number, timelineEnd = 0, minStart = 0): number {
  const lo = Math.min(0, minStart)
  let s = Math.max(lo, start + delta)
  if (timelineEnd > 0) s = Math.min(s, Math.max(lo, timelineEnd - MIN_CLIP_DURATION))
  return s
}

/**
 * Limits a shift shared by several clips (their starts at drag start): none goes below `minStart` (or 0) or starts past
 * `timelineEnd - MIN_CLIP_DURATION` (when the timeline is known). The lower bound wins when the group cannot fit.
 */
export function limitGroupDelta(starts: number[], delta: number, timelineEnd = 0, minStart = 0): number {
  if (starts.length === 0) return delta
  const lo = Math.min(0, minStart)
  let d = delta
  if (timelineEnd > 0) d = Math.min(d, Math.max(lo, timelineEnd - MIN_CLIP_DURATION) - Math.max(...starts))
  return Math.max(d, lo - Math.min(...starts))
}

// ------------------------------------------------------------------ the video's trim (ruler = the whole source)
// Engine times ("output time") start at the first kept frame; the ruler starts at the source's 0. With `origin` = the
// trim start, a time t of the engine sits at origin + t on the ruler.

/** Ruler time of an engine time. */
export const toRuler = (t: number, origin: number) => origin + t
/** Engine time of a ruler time, kept inside the kept range [0, duration] (clicking outside seeks to the nearest edge). */
export function fromRuler(r: number, origin: number, duration: number): number {
  return clamp(fin(r) - origin, 0, Math.max(0, duration))
}

export interface Range {
  start: number
  end: number
}
export interface TrimDragOpts {
  /** Length of the whole source. */
  total: number
  /** Shortest kept range. */
  minLen: number
  /** Snap targets in source seconds (playhead, clip edges...). */
  targets?: readonly number[]
  /** Snap distance in seconds; 0 disables snapping (Alt). */
  threshold?: number
}
/**
 * A trim handle dragged by dt seconds from the range at drag start: the moving edge is snapped to a target, then kept
 * inside [0, total] and at least `minLen` from the other edge. The other edge never moves.
 */
export function dragTrimHandle(orig: Range, handle: 'start' | 'end', dt: number, o: TrimDragOpts): Range {
  const total = Math.max(0, fin(o.total))
  const minLen = Math.min(Math.max(0, o.minLen), total)
  let v = (handle === 'start' ? orig.start : orig.end) + fin(dt)
  const thr = o.threshold ?? 0
  if (thr > 0 && o.targets?.length) {
    const s = snapValue(v, o.targets, thr)
    if (s !== null) v = s
  }
  if (handle === 'start') return { start: clamp(v, 0, Math.max(0, orig.end - minLen)), end: orig.end }
  return { start: orig.start, end: clamp(v, Math.min(total, orig.start + minLen), total) }
}
/** Keyboard nudge of one trim handle by `delta` seconds (same bounds as dragTrimHandle, no snapping). */
export function nudgeTrimHandle(orig: Range, handle: 'start' | 'end', delta: number, total: number, minLen: number): Range {
  return dragTrimHandle(orig, handle, delta, { total, minLen })
}

// ------------------------------------------------------------------ the loop (the video plays again until its length)

export interface LoopDragOpts {
  /** Length of one pass (the kept range): the loop never gets shorter than this. */
  kept: number
  /** Longest length. */
  max: number
  /** Snap targets in engine seconds (audio clip ends, playhead, whole passes). */
  targets?: readonly number[]
  /** Snap distance in seconds; 0 disables snapping (Alt). */
  threshold?: number
}
/** The loop length dragged by dt seconds from `orig` (the length at drag start; the kept length when there was no loop): snapped, then kept in [kept, max]. */
export function dragLoopLength(orig: number, dt: number, o: LoopDragOpts): number {
  let v = fin(orig) + fin(dt)
  const thr = o.threshold ?? 0
  if (thr > 0 && o.targets?.length) {
    const s = snapValue(v, o.targets, thr)
    if (s !== null) v = s
  }
  return clamp(v, Math.max(0, o.kept), Math.max(o.kept, o.max))
}
/** Whole passes of a `kept`-second clip up to `max` seconds (at most `limit` of them), as snap targets. */
export function passTargets(kept: number, max: number, limit = 60): number[] {
  const out: number[] = []
  if (!(kept > 0)) return out
  for (let k = 2; k * kept <= max + EPS && out.length < limit; k++) out.push(k * kept)
  return out
}
/** Number of passes a loop of `total` seconds makes (the last one may be cut short). */
export function passCount(kept: number, total: number): number {
  return kept > 0 ? Math.max(1, Math.ceil(total / kept - 1e-9)) : 1
}

// ------------------------------------------------------------------ the video sound's cuts (engine time, inside [0, duration])

export interface Cut {
  from: number
  to: number
}
/** One cut edge of the video's sound dragged by dt: snapped, kept inside [0, duration] and at least MIN_CLIP_DURATION from the other edge. */
export function dragCutEdge(orig: Cut, edge: 'from' | 'to', dt: number, duration: number, targets: readonly number[] = [], threshold = 0): Cut {
  const dur = Math.max(0, fin(duration))
  let v = (edge === 'from' ? orig.from : orig.to) + fin(dt)
  if (threshold > 0 && targets.length) {
    const s = snapValue(v, targets, threshold)
    if (s !== null) v = s
  }
  if (edge === 'from') return { from: clamp(v, 0, Math.max(0, Math.min(dur, orig.to) - MIN_CLIP_DURATION)), to: orig.to }
  return { from: orig.from, to: clamp(v, Math.min(dur, orig.from + MIN_CLIP_DURATION), dur) }
}
