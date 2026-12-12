// The Look tab's sections: which settings each one holds, what resets, which start open. Framework-free.

import { DEFAULT_SETTINGS, type Settings } from './settings'

export type SectionId = 'characters' | 'colour' | 'tone' | 'detail' | 'glow' | 'effects' | 'finish'

export interface SectionDef {
  id: SectionId
  title: string
  keys: (keyof Settings)[]
}

export const LOOK_SECTIONS: SectionDef[] = [
  { id: 'characters', title: 'Characters', keys: ['cols', 'charset', 'customChars', 'fontId', 'bold'] },
  { id: 'colour', title: 'Colour', keys: ['colorMode', 'vivid', 'minBrightness', 'monoColor', 'paletteId', 'paletteDark', 'paletteMid', 'paletteLight', 'bgColor', 'transparentBg', 'invert'] },
  { id: 'tone', title: 'Tone', keys: ['brightness', 'contrast', 'gamma', 'saturation'] },
  { id: 'detail', title: 'Detail', keys: ['edgeMode', 'edgeStrength', 'dither'] },
  { id: 'glow', title: 'Glow', keys: ['glow', 'glowSpread'] },
  { id: 'effects', title: 'Effects', keys: ['hue', 'rgbSplit'] },
  { id: 'finish', title: 'Finish', keys: ['grain', 'vignette', 'scanlines', 'paper', 'dust', 'age', 'lightLeak'] },
]

const section = (id: SectionId) => LOOK_SECTIONS.find((x) => x.id === id)!

/** True when any field of the section differs from the default. */
export function sectionDirty(s: Settings, id: SectionId): boolean {
  return section(id).keys.some((k) => s[k] !== DEFAULT_SETTINGS[k])
}

/** The changes that put one section back to the defaults (one assignment = one undo step). */
export function sectionDefaults(id: SectionId): Partial<Settings> {
  const out: Record<string, unknown> = {}
  for (const k of section(id).keys) out[k] = DEFAULT_SETTINGS[k]
  return out as Partial<Settings>
}

/** Characters and Colour always start open; the others when the current look already uses them. */
export function defaultOpen(s: Settings): Record<SectionId, boolean> {
  return {
    characters: true,
    colour: true,
    tone: sectionDirty(s, 'tone'),
    detail: sectionDirty(s, 'detail'),
    glow: false,
    effects: sectionDirty(s, 'effects'),
    finish: sectionDirty(s, 'finish'),
  }
}

const KEY = 'ascii-studio:look-sections:v1'

/** The sections the user opened or closed themselves (the rest follow `defaultOpen`). */
export function loadOpenState(): Partial<Record<SectionId, boolean>> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>
    const out: Partial<Record<SectionId, boolean>> = {}
    for (const d of LOOK_SECTIONS) if (typeof raw[d.id] === 'boolean') out[d.id] = raw[d.id] as boolean
    return out
  } catch {
    return {}
  }
}

export function saveOpenState(state: Partial<Record<SectionId, boolean>>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
  } catch {
    /* storage may be unavailable */
  }
}
