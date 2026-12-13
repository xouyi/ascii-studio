// HTML and SVG export of one frame: real, selectable, coloured text. Framework-free apart from the
// converter it drives. Colours come from `cellColors`, glyphs from the ramp of the render options.

import { Converter, EMPTY_GLYPH, type AsciiFrame } from './convert'
import { buildOptions } from './pipeline'
import { cellColors, type RenderOptions } from './render'
import type { Settings } from './settings'
import type { FrameSource } from './source'

/** A stretch of equally coloured, non-blank-ended text starting at column `x`. */
interface Run {
  x: number
  text: string
  /** Number of cells the run covers. */
  len: number
  color: string
  /** Nothing may be appended (a glyph with a deviating advance). */
  closed?: boolean
}

const hex2 = (n: number) => (n < 16 ? '0' : '') + n.toString(16)

function escapeText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
function escapeAttr(s: string): string {
  return escapeText(s).replace(/"/g, '&quot;')
}
/** Strips characters that are not allowed in XML 1.0 and in HTML text (controls, lone surrogates). */
function cleanChar(ch: string): string {
  // eslint-disable-next-line no-control-regex
  return /[\u0000-\u001f\u007f-\u009f￾￿\ud800-\udfff]/.test(ch) && !/^[\ud800-\udbff][\udc00-\udfff]$/.test(ch) ? ' ' : ch
}

/** Glyphs of the ramp whose advance differs from the font's cell width (full-width characters, say). */
export function oddGlyphs(ramp: readonly string[], family: string, bold: boolean): Set<string> {
  const odd = new Set<string>()
  const ctx =
    typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null
  if (!ctx) return odd
  ctx.font = `${bold ? 700 : 400} 100px ${family}`
  const cell = ctx.measureText('M').width
  for (const ch of new Set(ramp)) {
    if (!ch || ch === ' ') continue
    if (Math.abs(ctx.measureText(ch).width - cell) > cell * 0.02) odd.add(ch)
  }
  return odd
}

/**
 * Splits every row into runs of equal colour. Blank cells take the colour of the run before them, so
 * they never start a new run; a run neither starts nor ends with a blank. Glyphs in `odd` always form
 * a run of their own so a different advance cannot shift what follows.
 */
function rowRuns(frame: AsciiFrame, render: RenderOptions, odd: ReadonlySet<string>): Run[][] {
  const colors = cellColors(frame, render)
  const uniform = render.colorMode === 'mono' && !render.text
  const mono = hexOf(render.monoColor)
  const rows: Run[][] = []
  for (let y = 0; y < frame.rows; y++) {
    const runs: Run[] = []
    let cur: Run | null = null
    let pending = 0
    for (let x = 0; x < frame.cols; x++) {
      const i = y * frame.cols + x
      const g = frame.glyph[i]!
      const ch = g === EMPTY_GLYPH ? ' ' : cleanChar(render.ramp[g] ?? ' ')
      if (ch === ' ' || ch === '') {
        pending++
        continue
      }
      const color = uniform ? mono : `#${hex2(colors[i * 3]!)}${hex2(colors[i * 3 + 1]!)}${hex2(colors[i * 3 + 2]!)}`
      const isOdd = odd.has(ch)
      if (cur && cur.color === color && !isOdd && !cur.closed) {
        cur.text += ' '.repeat(pending) + ch
        cur.len += pending + 1
      } else {
        cur = { x, text: ch, len: 1, color }
        runs.push(cur)
        if (isOdd) cur.closed = true
      }
      pending = 0
    }
    rows.push(runs)
  }
  return rows
}

function hexOf(c: string): string {
  return /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : '#e8e8e8'
}

export interface MarkupInput {
  frame: AsciiFrame
  render: RenderOptions
  charAspect: number
  /** Glyphs with a deviating advance; see `oddGlyphs`. Computed from the render options when omitted. */
  odd?: ReadonlySet<string>
  title?: string
}

const num = (n: number) => String(Math.round(n * 1000) / 1000)

/** A complete, self-contained HTML5 document with the art in a `<pre>`. */
export function buildHtml(input: MarkupInput): string {
  const { frame, render, charAspect } = input
  const odd = input.odd ?? oddGlyphs(render.ramp, render.fontFamily, render.bold)
  const rows = rowRuns(frame, render, odd)
  const mono = render.colorMode === 'mono' && !render.text
  const bg = hexOf(render.bgColor)
  const fontCss = render.fontFamily.replace(/[<>]/g, '')
  const lines: string[] = []
  for (const runs of rows) {
    let line = ''
    let at = 0
    for (const r of runs) {
      line += ' '.repeat(r.x - at)
      at = r.x + r.len
      const body = odd.size ? htmlRunText(r.text, odd) : escapeText(r.text)
      line += mono ? body : `<span style="color:${r.color}">${body}</span>`
    }
    lines.push(line)
  }
  const css =
    `html{${render.transparentBg ? '' : `background:${bg};`}}` +
    `body{margin:0;padding:16px}` +
    `pre{margin:0;width:max-content;font:${render.bold ? 700 : 400} ${num(render.fontSize)}px/1 ${fontCss};` +
    `letter-spacing:0;font-kerning:none;font-variant-ligatures:none;-webkit-text-size-adjust:none;` +
    `color:${mono ? hexOf(render.monoColor) : '#e8e8e8'}}` +
    (odd.size ? `.w{display:inline-block;width:${num(charAspect)}em;overflow:visible}` : '')
  const title = escapeText(input.title?.trim() || 'ASCII art')
  return (
    `<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${title}</title>\n` +
    `<style>${css}</style>\n</head>\n<body>\n<pre>\n${lines.join('\n')}</pre>\n</body>\n</html>\n`
  )
}

function htmlRunText(text: string, odd: ReadonlySet<string>): string {
  let out = ''
  for (const ch of text) out += odd.has(ch) ? `<span class="w">${escapeText(ch)}</span>` : escapeText(ch)
  return out
}

/** An SVG of the same picture: one `<text>` per row, one `<tspan>` per run with an explicit position and length. */
export function buildSvg(input: MarkupInput): string {
  const { frame, render, charAspect } = input
  const odd = input.odd ?? oddGlyphs(render.ramp, render.fontFamily, render.bold)
  const rows = rowRuns(frame, render, odd)
  const mono = render.colorMode === 'mono' && !render.text
  const size = render.fontSize
  const cw = charAspect * size
  const width = Math.max(1, Math.ceil(frame.cols * cw))
  const height = Math.max(1, Math.ceil(frame.rows * size))
  const out: string[] = []
  for (let y = 0; y < rows.length; y++) {
    const runs = rows[y]!
    if (!runs.length) continue
    let row = `<text y="${num((y + 0.5) * size)}">`
    for (const r of runs) {
      const fill = mono ? '' : ` fill="${r.color}"`
      row += `<tspan x="${num(r.x * cw)}" textLength="${num(r.len * cw)}"${fill}>${escapeText(r.text)}</tspan>`
    }
    out.push(row + '</text>')
  }
  const title = escapeText(input.title?.trim() || 'ASCII art')
  const bg = render.transparentBg ? '' : `<rect width="${width}" height="${height}" fill="${hexOf(render.bgColor)}"/>\n`
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xml:space="preserve" role="img">\n` +
    `<title>${title}</title>\n${bg}` +
    `<g font-family="${escapeAttr(render.fontFamily)}" font-size="${num(size)}"${render.bold ? ' font-weight="700"' : ''} dominant-baseline="central" lengthAdjust="spacing"` +
    `${mono ? ` fill="${hexOf(render.monoColor)}"` : ''}>\n${out.join('\n')}\n</g>\n</svg>\n`
  )
}

/** Converts the current frame of the source the way the preview does. */
export function convertCurrent(source: FrameSource, s: Settings): MarkupInput {
  const o = buildOptions(s)
  const conv = new Converter()
  try {
    // Copy: the converter reuses its buffers and is disposed right after.
    const f = conv.convert(source, o.convert)
    const frame: AsciiFrame = { cols: f.cols, rows: f.rows, glyph: f.glyph.slice(), rgb: f.rgb.slice(), lum: f.lum.slice() }
    return { frame, render: o.render, charAspect: o.convert.charAspect, title: source.name ? source.name.replace(/\.[^.]+$/, '') : undefined }
  } finally {
    conv.dispose()
  }
}

export function exportHtml(source: FrameSource, s: Settings): string {
  return buildHtml(convertCurrent(source, s))
}

export function exportSvg(source: FrameSource, s: Settings): string {
  return buildSvg(convertCurrent(source, s))
}
