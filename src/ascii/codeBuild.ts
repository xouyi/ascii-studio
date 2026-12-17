import type { AsciiFrame } from './convert'
import type { BuildState, BuildStep } from './codePanel'

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/** Where cell (col, row) lies inside the step's box: 0 (first to appear) .. 1 (last), or -1 when the box does not cover it. */
function place(s: BuildStep, col: number, row: number, cols: number, rows: number): number {
  if (s.shape === 'ellipse') {
    const rx = Math.max(0.5, (s.w / 200) * cols), ry = Math.max(0.5, (s.h / 200) * rows)
    const dx = (col + 0.5 - (s.x / 100) * cols - rx) / rx, dy = (row + 0.5 - (s.y / 100) * rows - ry) / ry
    const d = Math.sqrt(dx * dx + dy * dy)
    return d <= 1 ? d : -1
  }
  const x0 = Math.floor((s.x / 100) * cols), x1 = Math.max(x0 + 1, Math.ceil(((s.x + s.w) / 100) * cols))
  const y0 = Math.floor((s.y / 100) * rows), y1 = Math.max(y0 + 1, Math.ceil(((s.y + s.h) / 100) * rows))
  if (col < x0 || col >= x1 || row < y0 || row >= y1) return -1
  return (row - y0 + (col - x0) / (x1 - x0)) / (y1 - y0)
}

/** Hides the cells whose code is not typed yet and greys those not yet coloured. Mutates one moment's frame; at b.p >= 1 it leaves the picture alone. */
export function applyBuild(frame: Pick<AsciiFrame, 'cols' | 'rows' | 'glyph' | 'rgb' | 'lum'>, b: BuildState, empty: number): void {
  if (b.p >= 1) return
  const { cols, rows, glyph, rgb, lum } = frame
  const n = cols * rows
  let anyDraw = false
  for (const s of b.steps) if (s.kind === 'draw') anyDraw = true
  const pDraw = clamp01(anyDraw ? (b.p - 0.85) / 0.15 : b.p / 0.7)
  const pColour = clamp01((b.p - 0.7) / 0.3)
  for (let i = 0; i < n; i++) {
    const col = i % cols, row = (i - col) / cols
    let draw = false, drawCovered = false, colour = false, colourCovered = false
    for (const s of b.steps) {
      const q = place(s, col, row, cols, rows)
      if (q < 0) continue
      const done = s.p > 0 && s.p >= q
      if (s.kind === 'draw') { drawCovered = true; if (done) draw = true } else { colourCovered = true; if (done) colour = true }
    }
    const q = i / n
    if (!drawCovered && pDraw > 0 && pDraw >= q) draw = true
    if (!colourCovered && pColour > 0 && pColour >= q) colour = true
    if (!draw) glyph[i] = empty
    else if (!colour) rgb[i * 3] = rgb[i * 3 + 1] = rgb[i * 3 + 2] = lum[i]!
  }
}
