// Settings model, presets and persistence. Framework-free.

import { fontLabel, isFontReady, isUserFontId, userFontFamily } from './fonts'
import type { CodeFrame } from './codePanel'
import type { TextOverlay } from './textOverlay'

export type ColorMode = 'color' | 'mono' | 'tint'
export type DitherMode = 'none' | 'floyd' | 'ordered'
export type EdgeMode = 'off' | 'over' | 'only'
export type CharsetId = 'standard' | 'detailed' | 'blocks' | 'dots' | 'binary' | 'katakana' | 'custom'

export interface Charset {
  id: CharsetId
  label: string
  chars: string
}

export const CHARSETS: Charset[] = [
  { id: 'standard', label: 'Standard', chars: ' .:-=+*#%@' },
  {
    id: 'detailed',
    label: 'Detailed',
    chars: ' .\'`^",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$',
  },
  { id: 'blocks', label: 'Blocks', chars: ' ░▒▓█' },
  { id: 'dots', label: 'Dots and circles', chars: ' ·•●' },
  { id: 'binary', label: 'Binary', chars: ' 01' },
  { id: 'katakana', label: 'Katakana (half-width)', chars: ' ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ' },
  { id: 'custom', label: 'Custom text', chars: '' },
]

export interface FontChoice {
  id: string
  label: string
  family: string
}

export const FONTS: FontChoice[] = [
  { id: 'mono', label: 'System monospace', family: 'ui-monospace, "DejaVu Sans Mono", Menlo, Consolas, "Liberation Mono", monospace' },
  { id: 'courier', label: 'Courier', family: '"Courier New", Courier, "Liberation Mono", monospace' },
  { id: 'consolas', label: 'Consolas / Menlo', family: 'Consolas, Menlo, Monaco, "Lucida Console", monospace' },
]

export interface Palette {
  id: string
  label: string
  /** 2 or 3 gradient stops, dark to light, as CSS hex strings. */
  stops: string[]
}

export const PALETTES: Palette[] = [
  { id: 'amber', label: 'Warm amber', stops: ['#3a1a05', '#e8892b', '#fff0c2'] },
  { id: 'snow', label: 'Snow blue', stops: ['#0c1d3d', '#5aa9ff', '#f2f8ff'] },
  { id: 'sakura', label: 'Sakura pink', stops: ['#3b1030', '#ff7eb6', '#fff0f6'] },
  { id: 'matrix', label: 'Matrix green', stops: ['#032b0f', '#1fd655', '#d8ffe3'] },
  { id: 'dusk', label: 'Dusk', stops: ['#1b1040', '#9b6bff', '#ffd1a8'] },
]

/** Palette id of the user's own three colours (not in PALETTES). */
export const CUSTOM_PALETTE_ID = 'custom'

/** Range of the columns setting (the Columns slider and the validation of stored values). */
export const COLS_MIN = 40
export const COLS_MAX = 300

export interface Settings {
  cols: number
  charset: CharsetId
  customChars: string
  fontId: string
  /** Natural glyph size in px. Not a user setting: always DEFAULT_SETTINGS.fontSize (export size is set by columns and scale). */
  fontSize: number
  bold: boolean
  colorMode: ColorMode
  monoColor: string
  /** One of PALETTES or CUSTOM_PALETTE_ID. */
  paletteId: string
  /** The custom palette's stops, dark to light (used when paletteId is CUSTOM_PALETTE_ID). */
  paletteDark: string
  paletteMid: string
  paletteLight: string
  minBrightness: number
  /** 0-100: how far cell colours are pushed towards full brightness; glyph density carries the shading. */
  vivid: number
  bgColor: string
  transparentBg: boolean
  glow: number
  invert: boolean
  brightness: number
  contrast: number
  gamma: number
  saturation: number
  dither: DitherMode
  /** Outline mode: direction glyphs (| - / \\) on detected edges, over the shading or alone. */
  edgeMode: EdgeMode
  /** 0-100: how easily an edge is drawn (higher = more, fainter edges). Only used when edgeMode is not 'off'. */
  edgeStrength: number
  // ---- Effects. 0 = off everywhere. Hue shift, RGB split and glow spread are looks; the rest exist to follow sound.
  /** 0-25: the picture is scaled up by this many percent around its centre. */
  zoom: number
  /** 0-100: the picture is displaced up to 2 cells, in a direction that changes with `fxTime`. */
  shake: number
  /** 0-100: percent of the way every colour (and the background) is moved to white. */
  flash: number
  /** 0-100: percent of the way every colour (and the background) is moved to its inverse. */
  invertFlash: number
  /** 0-360 degrees: hue rotation of all colours. 360 = unchanged. */
  hue: number
  /** 0-100: red and blue are offset in opposite directions, 100 = 1.5 cells each. */
  rgbSplit: number
  /** 0-100: widens the bloom radius (the glow amount sets its strength). */
  glowSpread: number
  // ---- Finish: overlays drawn on the finished picture (see finish.ts). 0-100 each, 0 = off. Looks, not layout.
  /** Film grain, animated over time. */
  grain: number
  /** Darkened corners. */
  vignette: number
  /** Horizontal CRT lines with a slow roll. */
  scanlines: number
  /** Paper texture (fibres, blotches, unevenness, a warm tone at high values). */
  paper: number
  /** Dust specks, hairs and vertical scratches that flicker like old film. */
  dust: number
  /** Faded, sepia toning: lifted blacks, lower contrast, warm cast. */
  age: number
  /** Warm light leaking in from an edge, drifting slowly. */
  lightLeak: number
  /**
   * Seconds on the timeline this frame is drawn for. Not a setting: `modulate` puts it on the per-frame copy so
   * shake moves the same way in the preview and in exports. Absent in stored settings, never validated or saved.
   */
  fxTime?: number
  /**
   * Effective column count of this frame when an Audio FX `cols` rule moves it away from `cols`. Not a setting: only
   * `modulate` sets it, on the per-frame copy. `cols` stays the BASE count and still decides the output's pixel size;
   * the grid is drawn with `fxCols` characters across that same canvas. Absent = `cols`. Never validated or saved.
   */
  fxCols?: number
  /** The text(s) on the grid at this moment (Text lane). Not a setting: only the timeline store sets it, on the per-frame copy. Never validated or saved. */
  texts?: TextOverlay[]
  /** The code panel at this moment. Not a setting: only the timeline store sets it, on the per-frame copy. Never validated or saved. */
  code?: CodeFrame
}

export const DEFAULT_SETTINGS: Settings = {
  cols: 120,
  charset: 'dots',
  customChars: ' .oO@',
  fontId: 'mono',
  fontSize: 12,
  bold: false,
  colorMode: 'color',
  monoColor: '#d9ecff',
  paletteId: 'snow',
  paletteDark: '#1a0f2e',
  paletteMid: '#e0508a',
  paletteLight: '#ffe9b8',
  minBrightness: 35,
  vivid: 60,
  bgColor: '#05070d',
  transparentBg: false,
  glow: 45,
  invert: false,
  brightness: 0,
  contrast: 10,
  gamma: 1,
  saturation: 145,
  dither: 'none',
  edgeMode: 'off',
  edgeStrength: 50,
  zoom: 0,
  shake: 0,
  flash: 0,
  invertFlash: 0,
  hue: 0,
  rgbSplit: 0,
  glowSpread: 0,
  grain: 0,
  vignette: 0,
  scanlines: 0,
  paper: 0,
  dust: 0,
  age: 0,
  lightLeak: 0,
}

const STORAGE_KEY = 'ascii-studio:settings:v2'

const NUMBER_RANGES: Partial<Record<keyof Settings, [number, number]>> = {
  cols: [COLS_MIN, COLS_MAX], minBrightness: [0, 80], vivid: [0, 100], glow: [0, 100],
  brightness: [-100, 100], contrast: [-100, 100], gamma: [0.3, 3], saturation: [0, 300], edgeStrength: [0, 100],
  zoom: [0, 25], shake: [0, 100], flash: [0, 100], invertFlash: [0, 100], hue: [0, 360], rgbSplit: [0, 100], glowSpread: [0, 100],
  grain: [0, 100], vignette: [0, 100], scanlines: [0, 100], paper: [0, 100], dust: [0, 100], age: [0, 100], lightLeak: [0, 100],
}
const CHOICES: Partial<Record<keyof Settings, string[]>> = {
  charset: CHARSETS.map((c) => c.id), paletteId: [...PALETTES.map((p) => p.id), CUSTOM_PALETTE_ID],
  colorMode: ['color', 'mono', 'tint'], dither: ['none', 'floyd', 'ordered'], edgeMode: ['off', 'over', 'only'],
}

/** Stored values come from outside: anything outside what the controls allow falls back to the default. */
function isValid(key: keyof Settings, v: unknown): boolean {
  const range = NUMBER_RANGES[key]
  if (range) return typeof v === 'number' && Number.isFinite(v) && v >= range[0] && v <= range[1]
  if (key === 'fontId') return FONTS.some((f) => f.id === v) || isUserFontId(v)
  const choices = CHOICES[key]
  if (choices) return choices.includes(v as string)
  if (key === 'monoColor' || key === 'bgColor' || key === 'paletteDark' || key === 'paletteMid' || key === 'paletteLight') return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)
  return true
}

/** Settings built from untrusted data: every missing or invalid field takes its default. */
export function sanitizeSettings(data: unknown): Settings {
  const parsed = (data && typeof data === 'object' ? data : {}) as Partial<Settings>
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS }
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    const v = parsed[key]
    if (key === 'fontSize') continue // pinned: stored values are ignored
    if (v !== undefined && typeof v === typeof DEFAULT_SETTINGS[key] && isValid(key, v)) out[key] = v
  }
  return out as unknown as Settings
}

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? sanitizeSettings(JSON.parse(raw)) : { ...DEFAULT_SETTINGS }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s))
  } catch {
    /* storage may be unavailable */
  }
}

/** A user font counts only once it is loaded in this scope; until then (or when it was deleted or never existed here) the default font stands in. */
export function getFont(id: string): FontChoice {
  const f = FONTS.find((f) => f.id === id)
  if (f) return f
  if (isUserFontId(id) && isFontReady(id)) return { id, label: fontLabel(id), family: userFontFamily(id, FONTS[0]!.family) }
  return FONTS[0]!
}

export function getPalette(id: string): Palette {
  return PALETTES.find((p) => p.id === id) ?? PALETTES[0]!
}

/** The gradient stops of the chosen palette, dark to light. */
export function paletteStops(s: Pick<Settings, 'paletteId' | 'paletteDark' | 'paletteMid' | 'paletteLight'>): string[] {
  return s.paletteId === CUSTOM_PALETTE_ID ? [s.paletteDark, s.paletteMid, s.paletteLight] : getPalette(s.paletteId).stops
}

export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return [255, 255, 255]
  const n = parseInt(m[1]!, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

// ------------------------------------------------------------------ presets

export const PRESET_GROUPS = ['Colour', 'Tinted', 'Mono', 'Outline', 'Retro', 'Vintage'] as const
export type PresetGroup = (typeof PRESET_GROUPS)[number]

export interface Preset {
  id: string
  label: string
  /** Heading of the built-in grid. Absent on the user's own looks. */
  group?: PresetGroup
  /** Look settings on top of DEFAULT_SETTINGS. Columns and font stay as the user set them. */
  patch: Partial<Settings>
}

/** Keys a preset never touches. */
const PRESET_KEEP: (keyof Settings)[] = ['cols', 'fontId']
/** Keys that only matter for some looks: a preset that does not set them leaves the user's values alone. */
export const PRESET_OPTIONAL: (keyof Settings)[] = ['customChars', 'paletteDark', 'paletteMid', 'paletteLight', 'edgeStrength']

export const PRESETS: Preset[] = [
  // ---- Colour: the picture's own colours
  { id: 'cozy', label: 'Cozy night', group: 'Colour', patch: {} },
  { id: 'blocks', label: 'Colour blocks', group: 'Colour', patch: { charset: 'blocks', colorMode: 'color', minBrightness: 0, vivid: 20, saturation: 150, glow: 0, bgColor: '#000000' } },
  { id: 'vivid', label: 'Vivid detail', group: 'Colour', patch: { charset: 'detailed', colorMode: 'color', minBrightness: 50, vivid: 85, saturation: 180, glow: 25, bold: true } },
  { id: 'neoncity', label: 'Neon city', group: 'Colour', patch: { charset: 'dots', colorMode: 'color', minBrightness: 20, vivid: 95, saturation: 240, contrast: 30, bgColor: '#03010a', glow: 90, glowSpread: 65 } },
  { id: 'pastel', label: 'Pastel dream', group: 'Colour', patch: { charset: 'dots', colorMode: 'color', minBrightness: 65, vivid: 30, saturation: 85, brightness: 12, contrast: -10, bgColor: '#241d33', glow: 55, glowSpread: 55 } },
  { id: 'poster', label: 'High-contrast poster', group: 'Colour', patch: { charset: 'standard', colorMode: 'color', minBrightness: 70, vivid: 100, saturation: 250, contrast: 65, gamma: 1.2, bold: true, bgColor: '#000000', glow: 0 } },
  // ---- Tinted: one palette
  { id: 'sakura', label: 'Sakura', group: 'Tinted', patch: { charset: 'dots', colorMode: 'tint', paletteId: 'sakura', bgColor: '#0d0409', glow: 55 } },
  { id: 'snow', label: 'Snow blue', group: 'Tinted', patch: { charset: 'dots', colorMode: 'tint', paletteId: 'snow', glow: 50 } },
  { id: 'dusk', label: 'Dusk detail', group: 'Tinted', patch: { charset: 'detailed', colorMode: 'tint', paletteId: 'dusk', bgColor: '#07040f', glow: 30 } },
  { id: 'vaporwave', label: 'Vaporwave', group: 'Tinted', patch: { charset: 'blocks', colorMode: 'tint', paletteId: 'custom', paletteDark: '#1c0b4d', paletteMid: '#ff6ad5', paletteLight: '#8bf3ff', bgColor: '#0f0524', glow: 55, glowSpread: 40, contrast: 20 } },
  { id: 'thermal', label: 'Thermal', group: 'Tinted', patch: { charset: 'blocks', colorMode: 'tint', paletteId: 'custom', paletteDark: '#1b0a5a', paletteMid: '#ff3b1f', paletteLight: '#fff06a', bgColor: '#05000f', glow: 35, contrast: 30 } },
  { id: 'gold', label: 'Gold foil', group: 'Tinted', patch: { charset: 'detailed', colorMode: 'tint', paletteId: 'custom', paletteDark: '#3d2506', paletteMid: '#d9a21b', paletteLight: '#fff3b0', bgColor: '#0a0603', glow: 40, contrast: 30, bold: true } },
  // ---- Mono: one ink colour
  { id: 'terminal', label: 'Classic terminal', group: 'Mono', patch: { charset: 'standard', colorMode: 'mono', monoColor: '#e8e8e8', bgColor: '#000000', glow: 0, contrast: 20 } },
  { id: 'paper', label: 'Newspaper', group: 'Mono', patch: { charset: 'detailed', colorMode: 'mono', monoColor: '#1a1a1a', bgColor: '#f2efe6', invert: true, glow: 0, contrast: 25 } },
  { id: 'dither', label: 'Dithered mono', group: 'Mono', patch: { charset: 'blocks', colorMode: 'mono', monoColor: '#ffffff', bgColor: '#000000', glow: 0, dither: 'floyd' } },
  { id: 'manga', label: 'Manga screentone', group: 'Mono', patch: { charset: 'dots', colorMode: 'mono', monoColor: '#14120f', bgColor: '#f5f0e1', invert: true, glow: 0, contrast: 35, brightness: 5, dither: 'ordered' } },
  { id: 'dots', label: 'Minimal dots', group: 'Mono', patch: { charset: 'dots', colorMode: 'mono', monoColor: '#c4c8d2', bgColor: '#0e0f13', glow: 0, contrast: 15 } },
  // ---- Outline: edges carry the picture
  { id: 'outline', label: 'Ink outline', group: 'Outline', patch: { charset: 'dots', colorMode: 'mono', monoColor: '#f4f1ea', bgColor: '#0b0b10', glow: 15, contrast: 25, edgeMode: 'only', edgeStrength: 55 } },
  { id: 'neon', label: 'Neon outline', group: 'Outline', patch: { charset: 'dots', colorMode: 'tint', paletteId: 'custom', paletteDark: '#2a0a4a', paletteMid: '#ff3d9a', paletteLight: '#7ff3ff', bgColor: '#07030f', glow: 60, contrast: 20, edgeMode: 'over', edgeStrength: 60 } },
  { id: 'anime', label: 'Anime ink', group: 'Outline', patch: { charset: 'dots', colorMode: 'color', minBrightness: 45, vivid: 70, saturation: 175, contrast: 25, bgColor: '#0a0a12', glow: 10, edgeMode: 'over', edgeStrength: 45 } },
  { id: 'blueprint', label: 'Blueprint', group: 'Outline', patch: { charset: 'standard', colorMode: 'mono', monoColor: '#f2f7ff', bgColor: '#0d3b8e', glow: 8, contrast: 25, edgeMode: 'only', edgeStrength: 50 } },
  // ---- Retro: screens of the past
  { id: 'matrix', label: 'Matrix rain', group: 'Retro', patch: { charset: 'katakana', colorMode: 'tint', paletteId: 'matrix', bgColor: '#000000', glow: 60, contrast: 25 } },
  { id: 'amber', label: 'Amber CRT', group: 'Retro', patch: { charset: 'standard', colorMode: 'tint', paletteId: 'amber', bgColor: '#070300', glow: 70, contrast: 20, bold: true } },
  { id: 'crtgreen', label: 'CRT green', group: 'Retro', patch: { charset: 'detailed', colorMode: 'mono', monoColor: '#33ff66', bgColor: '#010a03', glow: 75, glowSpread: 35, contrast: 25, bold: true } },
  { id: 'gameboy', label: 'Game Boy', group: 'Retro', patch: { charset: 'blocks', colorMode: 'tint', paletteId: 'custom', paletteDark: '#306230', paletteMid: '#8bac0f', paletteLight: '#9bbc0f', bgColor: '#0f380f', glow: 0, contrast: 25, dither: 'ordered' } },
  { id: 'vhs', label: 'VHS glitch', group: 'Retro', patch: { charset: 'standard', colorMode: 'color', minBrightness: 40, saturation: 170, contrast: 20, bgColor: '#0a0a0f', glow: 35, rgbSplit: 45, hue: 12 } },
  // ---- Vintage: old photographs, paper and film (the Finish overlays)
  { id: 'oldphoto', label: 'Old photo', group: 'Vintage', patch: { charset: 'detailed', colorMode: 'tint', paletteId: 'custom', paletteDark: '#241709', paletteMid: '#a8845a', paletteLight: '#f1e2bf', bgColor: '#150d05', glow: 12, contrast: 25, grain: 40, vignette: 60, dust: 35, age: 55, paper: 20 } },
  { id: 'typewriter', label: 'Typewriter', group: 'Vintage', patch: { charset: 'detailed', colorMode: 'mono', monoColor: '#26221c', bgColor: '#e9e0cb', invert: true, glow: 0, contrast: 30, bold: true, paper: 75, grain: 18, vignette: 18, age: 22, dust: 12 } },
  { id: 'vhstape', label: 'VHS tape', group: 'Vintage', patch: { charset: 'standard', colorMode: 'color', minBrightness: 40, vivid: 70, saturation: 170, contrast: 20, bgColor: '#08080d', glow: 40, rgbSplit: 40, hue: 8, scanlines: 60, grain: 40, vignette: 25 } },
  { id: 'crtterminal', label: 'CRT terminal', group: 'Vintage', patch: { charset: 'detailed', colorMode: 'mono', monoColor: '#4dff7c', bgColor: '#010802', glow: 80, glowSpread: 40, contrast: 25, bold: true, scanlines: 85, vignette: 60, grain: 14 } },
  { id: 'film8mm', label: '8 mm film', group: 'Vintage', patch: { charset: 'dots', colorMode: 'color', minBrightness: 40, vivid: 55, saturation: 120, contrast: 20, bgColor: '#0c0804', glow: 25, grain: 45, dust: 70, vignette: 50, age: 40, lightLeak: 50 } },
]

/** The full settings a preset produces, keeping the user's size and font choices. */
export function presetSettings(p: Preset, current: Settings): Settings {
  const out = { ...DEFAULT_SETTINGS, ...p.patch } as Settings
  const keep = out as unknown as Record<string, unknown>
  for (const k of PRESET_KEEP) keep[k] = current[k]
  // Values a look carries only when it uses them (custom characters, custom palette, edge strength).
  for (const k of PRESET_OPTIONAL) if (p.patch[k] === undefined) keep[k] = current[k]
  return out
}

export function isPresetActive(p: Preset, current: Settings): boolean {
  const want = presetSettings(p, current)
  return (Object.keys(want) as (keyof Settings)[]).every((k) => want[k] === current[k])
}
