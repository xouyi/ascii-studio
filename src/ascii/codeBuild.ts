import type { AsciiFrame } from './convert'
import type { BuildState, BuildStep } from './codePanel'

/** Deterministic per-cell value in 0..1 (integer hash of col, row): same cell, same value, on every frame and in every worker. */
function noise(col: number, row: number): number {
  let h = Math.imul(col + 1, 374761393) ^ Math.imul(row + 1, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/** Ownership and position per cell. They depend only on the grid and the steps' geometry, never on time. */
interface Layout { owner: Int16Array; q: Float32Array; cOwner: Int16Array; cq: Float32Array }

/** Where a cell sits in a box when it appears: 0 first .. 1 last, or -1 when the box does not hold it. */
function place(s: BuildStep, bx: { x: number; y: number; w: number; h: number }, col: number, row: number, cols: number, rows: number): number {
  const x0 = Math.floor((bx.x / 100) * cols), x1 = Math.min(cols, Math.max(x0 + 1, Math.ceil(((bx.x + bx.w) / 100) * cols)))
  const y0 = Math.floor((bx.y / 100) * rows), y1 = Math.min(rows, Math.max(y0 + 1, Math.ceil(((bx.y + bx.h) / 100) * rows)))
  if (col < x0 || col >= x1 || row < y0 || row >= y1) return -1
  const n = noise(col, row)
  const w = x1 - x0, h = y1 - y0
  const dx = (col + 0.5 - x0) / w * 2 - 1, dy = (row + 0.5 - y0) / h * 2 - 1
  if (s.shape === 'ellipse' && dx * dx + dy * dy > 1) return -1
  if (s.reveal === 'scatter') return n
  const pos = s.reveal === 'rows' ? (row - y0) / h : s.reveal === 'rise' ? 1 - (row - y0) / h : s.reveal === 'sweep' ? (col - x0) / w : s.shape === 'ellipse' ? Math.sqrt(dx * dx + dy * dy) : Math.max(Math.abs(dx), Math.abs(dy))
  return 0.85 * clamp01(pos) + 0.15 * n
}

function layout(cols: number, rows: number, steps: readonly BuildStep[]): Layout {
  const n = cols * rows
  const L: Layout = { owner: new Int16Array(n).fill(-1), q: new Float32Array(n), cOwner: new Int16Array(n).fill(-1), cq: new Float32Array(n) }
  const best = new Float32Array(n).fill(Infinity), cBest = new Float32Array(n).fill(Infinity)
  let anyDraw = false
  steps.forEach((s, k) => {
    const draw = s.kind === 'draw'
    if (draw) anyDraw = true
    const [o, q, a] = draw ? [L.owner, L.q, best] : [L.cOwner, L.cq, cBest]
    for (const bx of s.boxes) {
      const area = bx.w * bx.h
      const x0 = Math.floor((bx.x / 100) * cols), x1 = Math.min(cols, Math.max(x0 + 1, Math.ceil(((bx.x + bx.w) / 100) * cols)))
      const y0 = Math.floor((bx.y / 100) * rows), y1 = Math.min(rows, Math.max(y0 + 1, Math.ceil(((bx.y + bx.h) / 100) * rows)))
      for (let row = y0; row < y1; row++) for (let col = x0; col < x1; col++) {
        const i = row * cols + col
        if (area > a[i]!) continue // the smallest box wins; a tie goes to the later section
        const v = place(s, bx, col, row, cols, rows)
        if (v < 0) continue
        a[i] = area; o[i] = k; q[i] = v
      }
    }
  })
  // Cells no draw step owns: the whole picture top to bottom when nothing else draws, else a thin scatter.
  const rest: BuildStep = { boxes: [], shape: 'rect', reveal: anyDraw ? 'scatter' : 'rows', kind: 'draw', p: 0 }
  const whole = { x: 0, y: 0, w: 100, h: 100 }
  for (let i = 0; i < n; i++) if (L.owner[i]! < 0) L.q[i] = place(rest, whole, i % cols, (i / cols) | 0, cols, rows)
  return L
}

// Two entries: a preview and an export (or a resize) can alternate without recomputing every frame.
const cache: { key: string; layout: Layout }[] = []

function layoutFor(cols: number, rows: number, steps: readonly BuildStep[]): Layout {
  const key = `${cols}x${rows}|` + steps.map((s) => `${s.kind[0]}${s.shape[0]}${s.reveal}${s.boxes.map((b) => `${b.x},${b.y},${b.w},${b.h}`).join(';')}`).join('|')
  const hit = cache.findIndex((e) => e.key === key)
  if (hit >= 0) return cache[hit]!.layout
  const entry = { key, layout: layout(cols, rows, steps) }
  cache.unshift(entry)
  cache.length = Math.min(cache.length, 2)
  return entry.layout
}

/** Hides the cells whose code is not typed yet and greys those not yet coloured. Mutates one moment's frame; at b.p >= 1 it leaves the picture alone. */
export function applyBuild(frame: Pick<AsciiFrame, 'cols' | 'rows' | 'glyph' | 'rgb' | 'lum'>, b: BuildState, empty: number): void {
  if (b.p >= 1) return
  const { cols, rows, glyph, rgb, lum } = frame
  const { owner, q, cOwner, cq } = layoutFor(cols, rows, b.steps)
  const n = cols * rows
  for (let i = 0; i < n; i++) {
    const o = owner[i]!
    const p = o < 0 ? b.p : b.steps[o]!.p
    if (!(p > 0 && p >= 0.65 * q[i]!)) { glyph[i] = empty; continue }
    const c = cOwner[i]!
    const coloured = c >= 0 ? b.steps[c]!.p > 0 && b.steps[c]!.p >= cq[i]! : p >= 0.35 + 0.65 * q[i]!
    if (!coloured) rgb[i * 3] = rgb[i * 3 + 1] = rgb[i * 3 + 2] = lum[i]!
  }
}
