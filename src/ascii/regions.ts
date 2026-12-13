// Timeline regions: spans of the timeline with their own look or their own sound-reactive rules. Framework-free, pure.
//
// Import note: audio/types.ts imports this file (to sanitise AudioSpec) and this file imports audio/types.ts. Every use
// of the other module's exports is INSIDE a function (never at module top level), so the cycle is harmless.

import { cleanName } from './userPresets'
import { DEFAULT_SETTINGS, sanitizeSettings, type Settings } from './settings'
import { animState, combineAnim, type TextOverlay } from './textOverlay'
import { MAX_TEXT_LENGTH, MAX_TEXT_LINES, TEXT_ANIMS, TEXT_DEFAULTS, TEXT_FONTS, TEXT_RANGES, TEXT_STYLE_KEYS, type TextFields } from './textStyle'
import { INTENSITY_DEFAULT, INTENSITY_MAX, INTENSITY_MIN, MAX_ID_LENGTH, MAX_RULES, newId, sanitizeRule, type ReactiveRule } from './audio/types'

export type RegionKind = 'look' | 'fx' | 'text'

export interface RegionBase {
  id: string
  /** '' = no custom name; UI shows 'Look' / 'Audio FX'. Max 40 chars. */
  name: string
  /** Engine seconds (0 = first kept frame, like audio clips). end - start >= MIN_REGION_LENGTH. */
  start: number
  end: number
  /** Seconds, each 0..(end-start), fadeIn + fadeOut <= end - start. */
  fadeIn: number
  fadeOut: number
  enabled: boolean
  /** True = the region lasts until the end of the timeline, whatever it is now (the stored `end` is then only a hint). */
  toEnd: boolean
}
export interface LookRegion extends RegionBase {
  look: Settings
}
export interface FxSettings {
  intensity: number
  sensitivity: number
  smoothing: number
  rules: ReactiveRule[]
}
export interface FxRegion extends RegionBase {
  fx: FxSettings
}

/**
 * A text on the picture: `mode` 'overlay' = real text drawn over the finished picture (style fields, the fades animate it),
 * 'grid' = characters written into the ASCII cells (only text, x, y, color; the fades are a typewriter).
 */
export interface TextRegion extends RegionBase, TextFields {}

export const MAX_REGIONS = 24
export const MIN_REGION_LENGTH = 0.2
export const DEFAULT_REGION_LENGTH = 5
export const TEXT_REGION_LENGTH = 3
export const MAX_REGION_NAME = 40
/** Latest time (s) a region may reach (same bound as clip starts). */
export const MAX_REGION_TIME = 36000

/** Settings keys a look region can NOT change: the grid and the font come from the base look (only an Audio FX `cols` rule moves the grid, and it keeps the output size). */
export const REGION_LOCKED_KEYS: readonly (keyof Settings)[] = [
  'cols', 'charset', 'customChars', 'fontId', 'fontSize', 'bold', 'transparentBg', 'edgeMode',
]
/** Settings keys a look region may change (everything except the locked ones, fxTime and fxCols). */
export const REGION_LOOK_KEYS: readonly (keyof Settings)[] = (Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]).filter(
  (k) => k !== 'fxTime' && k !== 'fxCols' && !REGION_LOCKED_KEYS.includes(k),
)

// ---------------------------------------------------------------- weight and blending

/** Where a region really ends: the end of the timeline when it is attached to it (no length given = never), else its own end. */
export function regionEnd(r: { end: number; toEnd?: boolean }, timelineEnd?: number): number {
  return r.toEnd ? (timelineEnd === undefined ? Infinity : timelineEnd) : r.end
}

/** 0..1 weight of a region at t (0 outside [start, end) or when disabled): ramps up over fadeIn, down over fadeOut. `timelineEnd` is the timeline's length (for `toEnd` regions). */
export function regionWeight(r: RegionBase, t: number, timelineEnd?: number): number {
  if (timelineEnd !== undefined && t >= timelineEnd) t = timelineEnd - 1e-6 // the very end still counts as inside
  const end = regionEnd(r, timelineEnd)
  if (!r.enabled || !(t >= r.start) || !(t < end)) return 0
  let w = 1
  if (r.fadeIn > 0) w = Math.min(w, (t - r.start) / r.fadeIn)
  if (r.fadeOut > 0) w = Math.min(w, (end - t) / r.fadeOut)
  return w < 0 ? 0 : w > 1 ? 1 : w
}

/** The enabled region of a (sorted, non-overlapping) list that is active at t, with its weight; null when none has weight > 0. */
export function activeRegion<T extends RegionBase>(regions: readonly T[], t: number, timelineEnd?: number): { region: T; weight: number } | null {
  if (timelineEnd !== undefined && t >= timelineEnd) t = timelineEnd - 1e-6 // the very end still counts as inside
  for (let i = 0; i < regions.length; i++) {
    const r = regions[i]!
    if (!r.enabled || !(t >= r.start) || !(t < regionEnd(r, timelineEnd))) continue
    const w = regionWeight(r, t, timelineEnd)
    if (w > 0) return { region: r, weight: w }
  }
  return null
}

/** The text at t (none, or the one active region's text with its animation state; a grid text's typewriter count comes from its weight). */
export function overlaysAt(regions: readonly TextRegion[], t: number, timelineEnd?: number): TextOverlay[] {
  if (timelineEnd !== undefined && t >= timelineEnd) t = timelineEnd - 1e-6 // the very end still counts as inside
  const a = activeRegion(regions, t, timelineEnd)
  // An overlay text with no animation is there the whole region, even at the instant a fade-in would still have weight 0.
  const r = a?.region ?? regions.find((x) => x.mode === 'overlay' && x.enabled && t >= x.start && t < regionEnd(x, timelineEnd))
  if (!r) return []
  const chars = [...r.text].length
  if (r.mode === 'grid') return [{ ...pick(r), shown: Math.ceil(a!.weight * chars), alpha: 1, rise: 0 }]
  const end = regionEnd(r, timelineEnd)
  const pIn = r.fadeIn > 0 ? (t - r.start) / r.fadeIn : 1
  const pOut = r.fadeOut > 0 ? (end - t) / r.fadeOut : 1
  const { alpha, shown, rise } = combineAnim(animState(r.animIn, pIn, chars), animState(r.animOut, pOut, chars))
  return [{ ...pick(r), shown, alpha, rise }]
}

/** The text fields of a region (no timing, no id). */
function pick(r: TextFields): TextFields {
  return { mode: r.mode, text: r.text, x: r.x, y: r.y, ...Object.fromEntries(TEXT_STYLE_KEYS.map((k) => [k, r[k]])) } as TextFields
}

const HEX = /^#[0-9a-f]{6}$/i
function lerpHex(a: string, b: string, w: number): string {
  let out = '#'
  for (let i = 1; i < 7; i += 2) {
    const x = parseInt(a.slice(i, i + 2), 16)
    const y = parseInt(b.slice(i, i + 2), 16)
    out += Math.round(x + (y - x) * w).toString(16).padStart(2, '0')
  }
  return out
}

/**
 * The base look with the active look region blended in (numbers and colours interpolate with the region's weight, switches
 * and choices flip at weight >= 0.5). Only REGION_LOOK_KEYS are taken from the region; the locked ones always come from
 * `base`. Returns `base` ITSELF when no enabled region has weight > 0 at t. `fxTime` is carried over from `base`.
 */
export function lookAt(base: Settings, regions: readonly LookRegion[], t: number, timelineEnd?: number): Settings {
  const a = activeRegion(regions, t, timelineEnd)
  if (!a) return base
  const w = a.weight
  const look = a.region.look as unknown as Record<string, unknown>
  const from = base as unknown as Record<string, unknown>
  const out: Record<string, unknown> = { ...from }
  for (const key of REGION_LOOK_KEYS) {
    const x = from[key]
    const y = look[key]
    if (y === undefined) continue
    if (typeof x === 'number' && typeof y === 'number') out[key] = w >= 1 ? y : x + (y - x) * w
    else if (typeof x === 'string' && typeof y === 'string' && HEX.test(x) && HEX.test(y)) out[key] = w >= 1 ? y.toLowerCase() : lerpHex(x, y, w)
    else out[key] = w >= 0.5 ? y : x
  }
  return out as unknown as Settings
}

// ---------------------------------------------------------------- drag maths

export interface RegionDragOpts {
  /** The other regions of the same kind. */
  others: readonly { start: number; end: number }[]
  /** Times (s) the edges snap to (playhead, clip edges, ...). */
  targets: readonly number[]
  /** Snap distance (s). */
  threshold: number
  /** Timeline length (s). */
  max: number
}

/** The free gap the region sits in: between the end of its left neighbour (or 0) and the start of its right one (or max). */
function gapOf(r: { start: number; end: number }, o: RegionDragOpts): { lo: number; hi: number } {
  const mid = (r.start + r.end) / 2
  let lo = 0
  let hi = Math.max(0, o.max)
  for (const x of o.others) {
    if ((x.start + x.end) / 2 <= mid) lo = Math.max(lo, x.end)
    else hi = Math.min(hi, x.start)
  }
  return { lo, hi }
}

/** Distance from `v` to the nearest target and that target (distance Infinity when none is within the threshold). */
function nearest(v: number, o: RegionDragOpts): { d: number; t: number } {
  let best = { d: Infinity, t: v }
  for (const t of o.targets) {
    const d = Math.abs(t - v)
    if (d <= o.threshold && d < best.d) best = { d, t }
  }
  return best
}
const snap = (v: number, o: RegionDragOpts) => nearest(v, o).t

/** Moves a region by dt keeping its length: either edge snaps to a target; it stays inside its gap and [0, max]. */
export function moveRegion(r: { start: number; end: number }, dt: number, o: RegionDragOpts): { start: number; end: number } {
  const len = r.end - r.start
  const { lo, hi } = gapOf(r, o)
  const maxStart = Math.max(lo, hi - len)
  const raw = r.start + (Number.isFinite(dt) ? dt : 0)
  const a = nearest(raw, o)
  const b = nearest(raw + len, o)
  const pick = a.d === Infinity && b.d === Infinity ? raw : a.d <= b.d ? a.t : b.t - len
  const start = Math.min(maxStart, Math.max(lo, pick))
  return { start, end: start + len }
}

/** Moves one edge by dt: the edge snaps to a target, keeps >= MIN_REGION_LENGTH and stays inside the gap. */
export function resizeRegion(r: { start: number; end: number }, edge: 'start' | 'end', dt: number, o: RegionDragOpts): { start: number; end: number } {
  const { lo, hi } = gapOf(r, o)
  const d = Number.isFinite(dt) ? dt : 0
  if (edge === 'start') {
    const limit = Math.max(lo, r.end - MIN_REGION_LENGTH)
    return { start: Math.min(limit, Math.max(lo, snap(r.start + d, o))), end: r.end }
  }
  const minEnd = r.start + MIN_REGION_LENGTH
  return { start: r.start, end: Math.min(Math.max(hi, minEnd), Math.max(minEnd, snap(r.end + d, o))) }
}

/**
 * Finds room for a new region of up to `len` seconds at `at`: in the gap containing `at` (room of at least
 * MIN_REGION_LENGTH after it), else the next gap after `at`, else any earlier one. Null when there is no room.
 */
export function placeRegion(others: readonly { start: number; end: number }[], at: number, len: number, max: number): { start: number; end: number } | null {
  const sorted = [...others].sort((a, b) => a.start - b.start)
  const gaps: { lo: number; hi: number }[] = []
  let cursor = 0
  for (const x of sorted) {
    if (x.start > cursor) gaps.push({ lo: cursor, hi: Math.min(x.start, max) })
    cursor = Math.max(cursor, x.end)
  }
  if (cursor < max) gaps.push({ lo: cursor, hi: max })
  const usable = gaps.filter((g) => g.hi - g.lo >= MIN_REGION_LENGTH - 1e-9)
  const t = Number.isFinite(at) ? Math.max(0, at) : 0
  const pick = (g: { lo: number; hi: number }, from: number) => ({ start: from, end: Math.min(g.hi, from + len) })
  for (const g of usable) if (t >= g.lo && g.hi - t >= MIN_REGION_LENGTH - 1e-9) return pick(g, t)
  for (const g of usable) if (g.lo >= t) return pick(g, g.lo)
  const g = usable[usable.length - 1]
  return g ? pick(g, g.lo) : null
}

/** Fades fitted into the length: each 0..len, fadeIn + fadeOut <= len (fadeOut gives way). */
export function fitFades(r: { start: number; end: number; fadeIn: number; fadeOut: number }): void {
  const len = Math.max(0, r.end - r.start)
  r.fadeIn = Math.min(len, Math.max(0, Number.isFinite(r.fadeIn) ? r.fadeIn : 0))
  r.fadeOut = Math.min(len - r.fadeIn, Math.max(0, Number.isFinite(r.fadeOut) ? r.fadeOut : 0))
}

// ---------------------------------------------------------------- sanitising

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}
function clampNum(v: unknown, min: number, max: number, def: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def
}

/** The shared fields of one region, or null when start / end are not numbers. `id` is made unique by the caller. */
function sanitizeBase(v: unknown): (RegionBase & { raw: Record<string, unknown> }) | null {
  if (!isObj(v)) return null
  if (typeof v.start !== 'number' || typeof v.end !== 'number' || !Number.isFinite(v.start) || !Number.isFinite(v.end)) return null
  const start = clampNum(v.start, 0, MAX_REGION_TIME, 0)
  const end = Math.min(MAX_REGION_TIME + MIN_REGION_LENGTH, Math.max(start + MIN_REGION_LENGTH, v.end))
  const r = {
    id: typeof v.id === 'string' ? v.id.slice(0, MAX_ID_LENGTH) : '',
    name: cleanName(v.name),
    start,
    end,
    fadeIn: clampNum(v.fadeIn, 0, end - start, 0),
    fadeOut: clampNum(v.fadeOut, 0, end - start, 0),
    enabled: v.enabled !== false,
    toEnd: v.toEnd === true,
    raw: v,
  }
  fitFades(r)
  return r
}

/** Sorted by start, overlaps removed (a later region is trimmed to start where the previous ended; dropped when too short), unique ids. */
function arrange<T extends RegionBase>(list: T[], prefix: string): T[] {
  list.sort((a, b) => a.start - b.start || a.end - b.end)
  const out: T[] = []
  const ids = new Set<string>()
  let cursor = 0
  for (const r of list) {
    if (r.start < cursor) r.start = cursor
    if (r.end - r.start < MIN_REGION_LENGTH - 1e-9) continue
    fitFades(r)
    if (!r.id || ids.has(r.id)) r.id = newId(prefix, ids)
    ids.add(r.id)
    cursor = r.end
    out.push(r)
  }
  return out
}

/** The regions of one kind from untrusted data: `extra` reads the kind's own fields from the raw object. */
function sanitizeRegions<T extends RegionBase>(v: unknown, prefix: string, extra: (raw: Record<string, unknown>) => Omit<T, keyof RegionBase>): T[] {
  if (!Array.isArray(v)) return []
  const list: T[] = []
  for (const x of v) {
    if (list.length >= MAX_REGIONS) break
    const b = sanitizeBase(x)
    if (!b) continue
    const { raw, ...base } = b
    list.push({ ...base, ...extra(raw) } as T)
  }
  return arrange(list, prefix)
}

export const sanitizeLookRegions = (v: unknown): LookRegion[] => sanitizeRegions<LookRegion>(v, 'lr', (raw) => ({ look: sanitizeSettings(raw.look) }))

/** Sound-reactive numbers and rules of a region (or a preset): clamped, rules unique and capped. */
export function sanitizeFx(v: unknown): FxSettings {
  const r = isObj(v) ? v : {}
  const rules: ReactiveRule[] = []
  const seen = new Set<string>()
  if (Array.isArray(r.rules)) {
    for (const x of r.rules) {
      if (rules.length >= MAX_RULES) break
      const rule = sanitizeRule(x)
      if (!rule) continue
      if (!rule.id || seen.has(rule.id)) rule.id = newId('r', seen)
      seen.add(rule.id)
      rules.push(rule)
    }
  }
  return {
    intensity: clampNum(r.intensity, INTENSITY_MIN, INTENSITY_MAX, INTENSITY_DEFAULT),
    sensitivity: clampNum(r.sensitivity, 0, 100, 50),
    smoothing: clampNum(r.smoothing, 0, 100, 40),
    rules,
  }
}

export const sanitizeFxRegions = (v: unknown): FxRegion[] => sanitizeRegions<FxRegion>(v, 'fr', (raw) => ({ fx: sanitizeFx(raw.fx) }))

/** Caption text: control characters other than newline removed, at most MAX_TEXT_LINES lines and MAX_TEXT_LENGTH characters. */
export function cleanText(v: unknown): string {
  const s = typeof v === 'string' ? v.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, '') : ''
  return [...s.split('\n').slice(0, MAX_TEXT_LINES).join('\n')].slice(0, MAX_TEXT_LENGTH).join('')
}

const hexOr = (v: unknown, def: string) => (typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : def)
const oneOf = <T extends string>(v: unknown, list: readonly T[], def: T): T => (list.includes(v as T) ? (v as T) : def)

/** The text fields of one region from untrusted data: out-of-range numbers clamp, unknown choices fall back; no `mode` = an old region = 'grid'. */
export function sanitizeTextFields(raw: Record<string, unknown>): TextFields {
  const d = TEXT_DEFAULTS
  const num = (k: keyof typeof TEXT_RANGES) => clampNum(raw[k], TEXT_RANGES[k][0], TEXT_RANGES[k][1], d[k])
  const anims = TEXT_ANIMS.map((a) => a.value)
  return {
    mode: raw.mode === 'overlay' ? 'overlay' : 'grid',
    text: cleanText(raw.text),
    x: num('x'),
    y: num('y'),
    color: hexOr(raw.color, d.color),
    font: oneOf(raw.font, TEXT_FONTS.map((f) => f.id), d.font),
    size: num('size'),
    bold: raw.bold === true,
    italic: raw.italic === true,
    upper: raw.upper === true,
    align: oneOf(raw.align, ['left', 'center', 'right'], d.align),
    opacity: num('opacity'),
    spacing: num('spacing'),
    lineHeight: num('lineHeight'),
    outlineColor: hexOr(raw.outlineColor, d.outlineColor),
    outlineWidth: num('outlineWidth'),
    shadowColor: hexOr(raw.shadowColor, d.shadowColor),
    shadowBlur: num('shadowBlur'),
    shadowOffset: num('shadowOffset'),
    boxOn: raw.boxOn === true,
    boxColor: hexOr(raw.boxColor, d.boxColor),
    boxOpacity: num('boxOpacity'),
    boxPad: num('boxPad'),
    boxRadius: num('boxRadius'),
    rotation: num('rotation'),
    animIn: oneOf(raw.animIn, anims, d.animIn),
    animOut: oneOf(raw.animOut, anims, d.animOut),
  }
}

export const sanitizeTextRegions = (v: unknown): TextRegion[] => sanitizeRegions<TextRegion>(v, 'tr', sanitizeTextFields)

/** A new text region (overlay mode, the defaults) with the given timing. */
export const newTextRegion = (base: RegionBase): TextRegion => ({ ...base, ...TEXT_DEFAULTS })
