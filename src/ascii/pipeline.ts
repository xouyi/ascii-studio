// Glue: source frame -> converter -> renderer, driven by Settings.

import { fxHex } from './fx'
import { finishOptions } from './finish'
import { Converter, EDGE_CHARS, rowsFor, type AsciiFrame, type ConvertOptions } from './convert'
import { rampForSettings } from './charset'
import { textChars } from './textOverlay'
import { measureCharAspect, Renderer, type Layout, type RenderOptions } from './render'
import { getFont, paletteStops, type Settings } from './settings'
import type { FrameSource } from './source'

/**
 * Conversion and drawing options for `s`. The grid has `s.fxCols` columns when an Audio FX `cols` rule moved it (else
 * `s.cols`). Pass the `source` (its size) whenever the result is DRAWN: the render options then carry `baseGrid`, the
 * grid `s.cols` gives, so the canvas keeps the base look's pixel size. Text-only callers may leave it out.
 */
export function buildOptions(s: Settings, source?: { width: number; height: number }): { convert: ConvertOptions; render: RenderOptions } {
  const font = getFont(s.fontId)
  const charAspect = measureCharAspect(font.family, s.bold)
  const baseCols = Math.max(1, Math.round(s.cols))
  const cols = s.fxCols === undefined ? baseCols : Math.max(1, Math.round(s.fxCols))
  const baseGrid = source && cols !== baseCols ? { cols: baseCols, rows: rowsFor(baseCols, source.width, source.height, charAspect) } : null
  const shades = rampForSettings(s)
  const edge = s.edgeMode !== 'off'
  // With edge mode on, the edge glyphs follow the brightness ramp: they are drawn and exported like
  // any glyph but never chosen by brightness.
  const ramp = edge ? [...shades, ...EDGE_CHARS] : shades
  const hue = s.hue ?? 0
  const flash = s.flash ?? 0
  const invertFlash = s.invertFlash ?? 0
  const colorFx = hue > 0 || flash > 0 || invertFlash > 0
  // Mono text has one colour (also used directly by the text-based exports): the effect goes into it here, once.
  const monoFx = colorFx && s.colorMode === 'mono'
  const zoom = s.zoom ?? 0
  const shake = s.shake ?? 0
  const rgbSplit = s.rgbSplit ?? 0
  const glowSpread = s.glowSpread ?? 0
  const finish = finishOptions(s)
  // Grid texts are written into the cells; overlay texts are drawn on the finished picture (render option `overlays`).
  const gridTexts = s.texts?.filter((t) => t.mode === 'grid')
  const texts = gridTexts?.length ? gridTexts : undefined
  const overlays = s.texts?.filter((t) => t.mode === 'overlay')
  const textFrom = ramp.length
  return {
    convert: {
      cols,
      charAspect,
      rampLength: shades.length,
      ...(edge ? { edge: { mode: s.edgeMode === 'only' ? 'only' : 'over', strength: s.edgeStrength, glyphBase: shades.length } } : {}),
      brightness: s.brightness,
      contrast: s.contrast,
      gamma: s.gamma,
      saturation: s.saturation,
      invert: s.invert,
      dither: s.dither,
      ...(texts ? { text: { overlays: texts, base: textFrom } } : {}),
      ...(s.code?.build ? { build: s.code.build } : {}),
    },
    render: {
      ramp: texts ? [...ramp, ...textChars(texts)] : ramp,
      ...(edge ? { edgeFrom: shades.length } : {}),
      ...(texts ? { text: { from: textFrom, color: texts[0]!.color } } : {}),
      invert: s.invert,
      fontFamily: font.family,
      fontSize: s.fontSize,
      bold: s.bold,
      colorMode: s.colorMode,
      monoColor: monoFx ? fxHex(s.monoColor, { hue, flash, invertFlash }) : s.monoColor,
      paletteStops: paletteStops(s),
      minBrightness: s.minBrightness,
      vivid: s.vivid,
      // The background follows the colour effects (a flash lights the whole picture, not only the glyphs).
      bgColor: colorFx ? fxHex(s.bgColor, { hue, flash, invertFlash }) : s.bgColor,
      transparentBg: s.transparentBg,
      glow: s.glow,
      ...(baseGrid ? { baseGrid } : {}),
      // Effect fields only exist while an effect is on, so an unmodulated look builds exactly the options it always did.
      ...(glowSpread > 0 ? { glowSpread } : {}),
      ...(colorFx && !monoFx ? { hue, flash, invertFlash } : {}),
      ...(zoom > 0 || shake > 0 || rgbSplit > 0 ? { fx: { zoom, shake, rgbSplit, shakeTime: s.fxTime ?? 0 } } : {}),
      ...(overlays?.length ? { overlays } : {}),
      ...(s.code ? { code: { frame: s.code } } : {}),
      ...(finish ? { finish } : {}),
    },
  }
}

export class AsciiPipeline {
  readonly converter = new Converter()
  readonly renderer: Renderer
  frame: AsciiFrame | null = null

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new Renderer(canvas)
  }

  options(s: Settings, source?: { width: number; height: number }): { convert: ConvertOptions; render: RenderOptions } {
    return buildOptions(s, source)
  }

  /** Frees the canvas memory of the converter and the renderer (the output canvas included). */
  dispose() {
    this.converter.dispose()
    this.renderer.dispose()
    this.canvas.width = this.canvas.height = 0
    this.frame = null
  }

  /** Converts the source's current frame and draws it. Returns the canvas layout. */
  process(
    source: FrameSource | Pick<FrameSource, 'width' | 'height' | 'draw' | 'frameId'>,
    s: Settings,
    scale: number | ((natural: Layout) => number),
  ): Layout {
    const o = this.options(s, source)
    this.frame = this.converter.convert(source, o.convert)
    let k: number
    if (typeof scale === 'function') {
      k = scale(this.renderer.computeLayout(this.frame, o.render, 1))
      k = Math.min(k, this.renderer.maxScale(this.frame, o.render))
    } else {
      k = scale
    }
    return this.renderer.render(this.frame, o.render, k)
  }
}
