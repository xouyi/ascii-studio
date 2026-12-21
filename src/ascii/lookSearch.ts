// The Look tab's searchable settings (Ctrl+K). Each key is the `data-setting` on its control in AppearanceTab.vue
// (lookSearch.test.ts fails when the two drift). `when` mirrors the control's v-if, so hidden settings are not listed.
import type { SectionId } from './lookSections'
import type { Settings } from './settings'

export interface SearchCtx {
  region: boolean
  qr: boolean
  /** The look being edited. */
  look: Settings
  /** The look the locked layout keys come from (the base look while a region is edited). */
  layout: Settings
}
export interface SearchItem {
  key: string
  label: string
  section: SectionId
  when?: (c: SearchCtx) => boolean
}

const SECTION_TITLE: Record<SectionId, string> = { characters: 'Characters', colour: 'Colour', tone: 'Tone', detail: 'Detail', glow: 'Glow', effects: 'Effects', finish: 'Finish' }
export const sectionTitle = (id: SectionId) => SECTION_TITLE[id]

const notQr = (c: SearchCtx) => !c.qr
const layoutOnly = (c: SearchCtx) => !c.qr && !c.region
const i = (section: SectionId, key: string, label: string, when?: SearchItem['when']): SearchItem => ({ key, label, section, when })

export const LOOK_SEARCH: SearchItem[] = [
  i('characters', 'cols', 'Columns', layoutOnly),
  i('characters', 'charset', 'Character set', layoutOnly),
  i('characters', 'customChars', 'Custom characters', (c) => layoutOnly(c) && c.look.charset === 'custom'),
  i('characters', 'fontId', 'Font', layoutOnly),
  i('characters', 'bold', 'Bold', layoutOnly),
  i('colour', 'colorMode', 'Colour mode', notQr),
  i('colour', 'vivid', 'Vividness', (c) => c.look.colorMode === 'color'),
  i('colour', 'minBrightness', 'Minimum brightness', (c) => c.look.colorMode === 'color'),
  i('colour', 'monoColor', 'Text colour', (c) => c.qr || c.look.colorMode === 'mono'),
  i('colour', 'paletteId', 'Palette', (c) => c.look.colorMode === 'tint'),
  i('colour', 'paletteColors', 'Custom palette colours', (c) => c.look.colorMode === 'tint' && c.look.paletteId === 'custom'),
  i('colour', 'bgColor', 'Background'),
  i('colour', 'transparentBg', 'Transparent background', layoutOnly),
  i('colour', 'invert', 'Invert', notQr),
  i('tone', 'brightness', 'Brightness', notQr),
  i('tone', 'contrast', 'Contrast', notQr),
  i('tone', 'gamma', 'Gamma', notQr),
  i('tone', 'saturation', 'Saturation', notQr),
  i('detail', 'edgeMode', 'Outlines', layoutOnly),
  i('detail', 'edgeStrength', 'Edge strength', (c) => notQr(c) && c.layout.edgeMode !== 'off'),
  i('detail', 'dither', 'Dithering', notQr),
  i('glow', 'glow', 'Glow', notQr),
  i('glow', 'glowSpread', 'Spread', notQr),
  i('effects', 'hue', 'Hue shift', notQr),
  i('effects', 'rgbSplit', 'RGB split', notQr),
  i('finish', 'finish', 'Finish'),
  i('finish', 'grain', 'Grain'),
  i('finish', 'vignette', 'Vignette'),
  i('finish', 'scanlines', 'Scanlines'),
  i('finish', 'paper', 'Paper'),
  i('finish', 'dust', 'Dust and scratches'),
  i('finish', 'age', 'Age'),
  i('finish', 'lightLeak', 'Light leak'),
]

/** Settings listed for this context that match the query (case-insensitive, on the label or the section). */
export function searchLook(query: string, ctx: SearchCtx): SearchItem[] {
  const q = query.trim().toLowerCase()
  return LOOK_SEARCH.filter((x) => (x.when?.(ctx) ?? true) && (!q || `${x.label} ${SECTION_TITLE[x.section]}`.toLowerCase().includes(q)))
}
