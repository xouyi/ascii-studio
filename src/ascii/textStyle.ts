// Text lane: what a text region holds (its style fields, limits, fonts, defaults and presets). Framework-free, pure.

import { FONTS } from './settings'

export type TextMode = 'overlay' | 'grid'
export type TextAnim = 'fade' | 'typewriter' | 'slide' | 'none'
export type TextAlign = 'left' | 'center' | 'right'

/** The look of an overlay text (a `grid` text only uses `color` and the typewriter). */
export interface TextStyle {
  /** `#rrggbb` */
  color: string
  font: string
  /** Text height, percent of the picture's height. */
  size: number
  bold: boolean
  italic: boolean
  upper: boolean
  align: TextAlign
  /** 0..100 */
  opacity: number
  /** Percent of the font size. */
  spacing: number
  /** Percent of the font size. */
  lineHeight: number
  outlineColor: string
  /** Percent of the font size; 0 = off. */
  outlineWidth: number
  shadowColor: string
  /** Percent of the font size; blur and offset 0 = off. */
  shadowBlur: number
  shadowOffset: number
  boxOn: boolean
  boxColor: string
  boxOpacity: number
  /** Percent of the font size. */
  boxPad: number
  /** 0..100 (100 = a pill). */
  boxRadius: number
  /** Degrees. */
  rotation: number
  animIn: TextAnim
  animOut: TextAnim
}

/** Everything a text region has besides the timing. `x` / `y` = centre of the block, percent of the picture. */
export interface TextFields extends TextStyle {
  mode: TextMode
  /** Up to MAX_TEXT_LINES lines. */
  text: string
  x: number
  y: number
}

export const MAX_TEXT_LENGTH = 300
export const MAX_TEXT_LINES = 6

export const TEXT_ANIMS: { value: TextAnim; label: string }[] = [
  { value: 'fade', label: 'Fade' },
  { value: 'typewriter', label: 'Typewriter' },
  { value: 'slide', label: 'Slide' },
  { value: 'none', label: 'None' },
]

/** System font stacks only (a worker cannot see web fonts). */
export const TEXT_FONTS: { id: string; label: string; family: string }[] = [
  { id: 'sans', label: 'Sans', family: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif' },
  { id: 'serif', label: 'Serif', family: 'Georgia, "Times New Roman", Times, "DejaVu Serif", serif' },
  { id: 'monospace', label: 'Monospace', family: 'ui-monospace, "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace' },
  { id: 'condensed', label: 'Condensed', family: 'Impact, Haettenschweiler, "Arial Narrow Bold", "Franklin Gothic Condensed", "Arial Narrow", sans-serif' },
  { id: 'rounded', label: 'Rounded', family: 'ui-rounded, "Hiragino Maru Gothic ProN", "Arial Rounded MT Bold", Quicksand, Nunito, system-ui, sans-serif' },
  { id: 'handwriting', label: 'Handwriting', family: '"Segoe Print", "Bradley Hand", "Comic Sans MS", "Apple Chancery", cursive' },
  ...FONTS.map((f) => ({ id: `ascii-${f.id}`, label: f.label, family: f.family })),
]

export const textFamily = (id: string): string => (TEXT_FONTS.find((f) => f.id === id) ?? TEXT_FONTS[0]!).family

/** The one place the defaults live (a new text region, and what a missing or invalid field falls back to). */
export const TEXT_DEFAULTS: TextFields = {
  mode: 'overlay',
  text: 'Text',
  x: 50,
  y: 85,
  color: '#ffffff',
  font: 'sans',
  size: 6,
  bold: false,
  italic: false,
  upper: false,
  align: 'center',
  opacity: 100,
  spacing: 0,
  lineHeight: 120,
  outlineColor: '#000000',
  outlineWidth: 0,
  shadowColor: '#000000',
  shadowBlur: 0,
  shadowOffset: 0,
  boxOn: false,
  boxColor: '#000000',
  boxOpacity: 60,
  boxPad: 30,
  boxRadius: 20,
  rotation: 0,
  animIn: 'fade',
  animOut: 'fade',
}

/** Allowed range of every number field: [min, max]. */
export const TEXT_RANGES = {
  x: [0, 100], y: [0, 100], size: [1, 40], opacity: [0, 100], spacing: [-5, 30], lineHeight: [80, 200], outlineWidth: [0, 20],
  shadowBlur: [0, 100], shadowOffset: [0, 50], boxOpacity: [0, 100], boxPad: [0, 100], boxRadius: [0, 100], rotation: [-180, 180],
} as const satisfies Record<string, readonly [number, number]>

/** The style keys (everything but mode, text and the position). */
export const TEXT_STYLE_KEYS = (Object.keys(TEXT_DEFAULTS) as (keyof TextFields)[]).filter((k) => k !== 'mode' && k !== 'text' && k !== 'x' && k !== 'y') as (keyof TextStyle)[]

/** One-click styles: they set the style fields (over the defaults), never the text, mode, position or timing. */
export const TEXT_PRESETS: { id: string; label: string; style: Partial<TextStyle> }[] = [
  { id: 'caption', label: 'Caption', style: { bold: true, outlineWidth: 8 } },
  { id: 'title', label: 'Title', style: { size: 14, bold: true, upper: true, font: 'condensed', spacing: 4, shadowBlur: 20, shadowOffset: 6 } },
  { id: 'boxed', label: 'Boxed', style: { boxOn: true, boxOpacity: 60, boxPad: 40, boxRadius: 25 } },
  { id: 'neon', label: 'Neon', style: { color: '#39ffe1', bold: true, shadowColor: '#39ffe1', shadowBlur: 60 } },
  { id: 'typewriter', label: 'Typewriter', style: { font: 'monospace', animIn: 'typewriter', animOut: 'none' } },
  { id: 'subtle', label: 'Subtle', style: { size: 3.5, opacity: 70 } },
]

/** A preset's full style (the defaults with the preset on top); the rotation is position, so it is left out. */
export function presetStyle(id: string): Omit<TextStyle, 'rotation'> {
  const { mode: _m, text: _t, x: _x, y: _y, rotation: _r, ...base } = TEXT_DEFAULTS
  const { rotation: _p, ...style } = TEXT_PRESETS.find((p) => p.id === id)?.style ?? {}
  return { ...base, ...style }
}
