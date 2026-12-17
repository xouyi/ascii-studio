// User-made presets: capture, validation, storage and JSON import / export. Framework-free.

import { CHARSETS, CUSTOM_PALETTE_ID, DEFAULT_SETTINGS, PALETTES, type Preset, type Settings } from './settings'

/**
 * The fields a preset controls: everything except columns and font. Custom characters, the custom
 * palette's colours and the edge strength are only stored when the look uses them (charset
 * 'custom', paletteId 'custom', edgeMode not 'off'); a look without them leaves the user's values alone. The sound
 * effects that are 0 at rest (zoom, shake, flash, invert flash) are not part of a look.
 */
export type PresetLook = Omit<
  Settings,
  'cols' | 'fontId' | 'fontSize' | 'customChars' | 'paletteDark' | 'paletteMid' | 'paletteLight' | 'edgeStrength' | 'zoom' | 'shake' | 'flash' | 'invertFlash' | 'fxTime' | 'fxCols' | 'texts' | 'code'
> & {
  customChars?: string
  paletteDark?: string
  paletteMid?: string
  paletteLight?: string
  edgeStrength?: number
}

export interface UserPreset {
  id: string
  label: string
  look: PresetLook
}

export const PRESET_FILE_APP = 'ascii-studio'
export const PRESET_FILE_VERSION = 1
export const PRESET_STORAGE_KEY = 'ascii-studio:presets:v1'
export const MAX_USER_PRESETS = 60
export const MAX_NAME = 40
export const MAX_CUSTOM_CHARS = 200
export const MAX_FILE_BYTES = 512 * 1024

type OptionalKey = 'customChars' | 'paletteDark' | 'paletteMid' | 'paletteLight' | 'edgeStrength'
type LookKey = Exclude<keyof PresetLook, OptionalKey>

const oneOf = (list: readonly string[]) => (v: unknown) => typeof v === 'string' && list.includes(v)
const range = (min: number, max: number) => (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max
const bool = (v: unknown) => typeof v === 'boolean'
const hex = (v: unknown) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)

/** One validator per look field; the ranges match the sliders. */
const VALIDATORS: Record<LookKey, (v: unknown) => boolean> = {
  charset: oneOf(CHARSETS.map((c) => c.id)),
  bold: bool,
  colorMode: oneOf(['color', 'mono', 'tint']),
  monoColor: hex,
  paletteId: oneOf([...PALETTES.map((p) => p.id), CUSTOM_PALETTE_ID]),
  minBrightness: range(0, 80),
  vivid: range(0, 100),
  bgColor: hex,
  transparentBg: bool,
  glow: range(0, 100),
  invert: bool,
  brightness: range(-100, 100),
  contrast: range(-100, 100),
  gamma: range(0.3, 3),
  saturation: range(0, 300),
  dither: oneOf(['none', 'floyd', 'ordered']),
  edgeMode: oneOf(['off', 'over', 'only']),
  // Hue shift, RGB split and glow spread are looks. Zoom, shake and flash are 0 at rest and not part of a look.
  hue: range(0, 360),
  rgbSplit: range(0, 100),
  glowSpread: range(0, 100),
  // Finish overlays are looks too.
  grain: range(0, 100),
  vignette: range(0, 100),
  scanlines: range(0, 100),
  paper: range(0, 100),
  dust: range(0, 100),
  age: range(0, 100),
  lightLeak: range(0, 100),
}

/** Fields stored only when relevant; see PresetLook. */
const OPTIONAL_VALIDATORS: Record<OptionalKey, (v: unknown) => boolean> = {
  customChars: (v) => typeof v === 'string' && v.length <= MAX_CUSTOM_CHARS,
  paletteDark: hex,
  paletteMid: hex,
  paletteLight: hex,
  edgeStrength: range(0, 100),
}
const OPTIONAL_KEYS = Object.keys(OPTIONAL_VALIDATORS) as OptionalKey[]
/** Whether a look uses the optional field, so it is worth storing. */
const OPTIONAL_USED: Record<OptionalKey, (l: Record<string, unknown>) => boolean> = {
  customChars: (l) => l.charset === 'custom',
  paletteDark: (l) => l.paletteId === CUSTOM_PALETTE_ID,
  paletteMid: (l) => l.paletteId === CUSTOM_PALETTE_ID,
  paletteLight: (l) => l.paletteId === CUSTOM_PALETTE_ID,
  edgeStrength: (l) => l.edgeMode !== 'off',
}
const LOOK_KEYS = Object.keys(VALIDATORS) as LookKey[]

export function captureLook(s: Settings): PresetLook {
  const look: Record<string, unknown> = {}
  for (const k of LOOK_KEYS) look[k] = s[k]
  for (const k of OPTIONAL_KEYS) if (OPTIONAL_USED[k](look)) look[k] = s[k]
  return look as unknown as PresetLook
}

export function cleanName(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME) : ''
}

/** Shared by the look, FX and region name lists: `fallback` is used when the cleaned name is empty. */
export function makeUniqueName(base: string, taken: Iterable<string>, fallback: string): string {
  const used = new Set(Array.from(taken, (n) => n.toLowerCase()))
  const name = cleanName(base) || fallback
  if (!used.has(name.toLowerCase())) return name
  const stem = name.slice(0, MAX_NAME - 4)
  for (let i = 2; ; i++) {
    const candidate = `${stem} ${i}`
    if (!used.has(candidate.toLowerCase())) return candidate
  }
}

/** 12 random hex digits after `prefix`. */
export function makeId(prefix: string): string {
  const bytes = new Uint8Array(6)
  crypto.getRandomValues(bytes)
  return `${prefix}${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`
}

/** `base`, or `base 2`, `base 3` ... the first one not in `taken` (compared case-insensitively). */
export function uniqueName(base: string, taken: Iterable<string>): string {
  return makeUniqueName(base, taken, 'Preset')
}

/**
 * Validates one look. Unknown keys are ignored, missing ones take the default, and any present value
 * of the wrong type or outside its range makes the whole look invalid (null).
 */
export function sanitizeLook(raw: unknown): PresetLook | null {
  if (!raw || typeof raw !== 'object') return null
  const src = raw as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const k of LOOK_KEYS) {
    const v = src[k]
    if (v === undefined) out[k] = DEFAULT_SETTINGS[k]
    else if (VALIDATORS[k](v)) out[k] = v
    else return null
  }
  for (const k of OPTIONAL_KEYS) {
    const v = src[k]
    if (v === undefined) continue
    if (!OPTIONAL_VALIDATORS[k](v)) return null
    out[k] = v
  }
  // Used fields that older files lack take the default; unused ones are dropped.
  for (const k of OPTIONAL_KEYS) {
    if (!OPTIONAL_USED[k](out)) delete out[k]
    else if (out[k] === undefined) out[k] = DEFAULT_SETTINGS[k]
  }
  return out as unknown as PresetLook
}

export function newId(): string {
  return makeId('u_')
}

/** The built-in preset shape the thumbnails and `presetSettings` already understand. */
export function toPreset(u: UserPreset): Preset {
  return { id: u.id, label: u.label, patch: u.look }
}

function sanitizeList(raw: unknown, existing: readonly string[] = [], keepIds = false): { presets: UserPreset[]; skipped: number } {
  const list = Array.isArray(raw) ? raw : []
  const names = [...existing]
  const ids = new Set<string>()
  const presets: UserPreset[] = []
  let skipped = 0
  for (const item of list) {
    const rec = item && typeof item === 'object' ? (item as Record<string, unknown>) : null
    const look = rec ? sanitizeLook(rec.look) : null
    if (!rec || !look || presets.length + existing.length >= MAX_USER_PRESETS) {
      skipped++
      continue
    }
    const label = uniqueName(cleanName(rec.label) || 'Imported preset', names)
    names.push(label)
    let id = newId()
    if (keepIds && typeof rec.id === 'string' && /^u_[0-9a-f]{12}$/.test(rec.id) && !ids.has(rec.id)) id = rec.id
    ids.add(id)
    presets.push({ id, label, look })
  }
  return { presets, skipped }
}

// ------------------------------------------------------------------ storage

export function loadUserPresets(): UserPreset[] {
  try {
    const raw = localStorage.getItem(PRESET_STORAGE_KEY)
    if (!raw) return []
    const data = JSON.parse(raw) as { presets?: unknown } | null
    return sanitizeList(data?.presets, [], true).presets
  } catch {
    return []
  }
}

export function saveUserPresets(list: readonly UserPreset[]): void {
  try {
    localStorage.setItem(PRESET_STORAGE_KEY, JSON.stringify({ app: PRESET_FILE_APP, version: PRESET_FILE_VERSION, presets: list }))
  } catch {
    /* storage may be unavailable */
  }
}

// ------------------------------------------------------------- import/export

export class PresetFileError extends Error {}

export function serializePresets(list: readonly UserPreset[]): string {
  return JSON.stringify(
    { app: PRESET_FILE_APP, version: PRESET_FILE_VERSION, presets: list.map((p) => ({ label: p.label, look: p.look })) },
    null,
    2,
  )
}

/** Parses a preset file. Throws PresetFileError (English message) when it is not one. */
export function parsePresetFile(text: string, existingNames: readonly string[]): { presets: UserPreset[]; skipped: number } {
  if (text.length > MAX_FILE_BYTES) throw new PresetFileError('The file is too large to be a preset file.')
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new PresetFileError('The file is not valid JSON.')
  }
  const rec = data && typeof data === 'object' ? (data as Record<string, unknown>) : null
  if (!rec || rec.app !== PRESET_FILE_APP || !Array.isArray(rec.presets)) throw new PresetFileError('The file is not an ASCII Studio preset file.')
  if (typeof rec.version !== 'number' || rec.version > PRESET_FILE_VERSION) throw new PresetFileError('The preset file version is not supported.')
  const { presets, skipped } = sanitizeList(rec.presets, existingNames)
  if (presets.length === 0) throw new PresetFileError(rec.presets.length ? 'No valid presets were found in the file.' : 'The file contains no presets.')
  return { presets, skipped }
}
