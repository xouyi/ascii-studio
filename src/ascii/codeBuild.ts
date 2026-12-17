import type { AsciiFrame } from './convert'
import type { BuildState, BuildStep } from './codePanel'

/** Deterministic per-cell value in 0..1 (integer hash of col, row): same cell, same value, on every frame and in every worker. */
function noise(col: number, row: number): number {
  let h = Math.imul(col + 1, 374761393) ^ Math.imul(row + 1, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/** Share of the cells in the sketch (the ones whose noise is below it) and the progress scale of the sketch: its cells come in by rows over the first 0.65 of SKETCH_END (0.65 is the row-order factor `skp >= 0.65 * sk`, sk <= 1), so the sketch is complete at about 0.12 of progress, not at SKETCH_END itself. */
export const SKETCH = 0.38
export const SKETCH_END = 0.18
/** Soft edge: how far past a box (share of its size; for an ellipse, of its radius) a cell may still join it. */
const SOFT = 0.06

/** Ownership and position per cell. They depend only on the grid and the steps' geometry, never on time. `sk`: when the cell comes in by rows with the ragged edge (flow, and the sketch). */
interface Layout { owner: Int16Array; q: Float32Array; cOwner: Int16Array; cq: Float32Array; nz: Float32Array; sk: Float32Array }

/** Where a cell sits in a box when it appears: 0 first .. 1 last, or -1 when the box does not hold it. Just outside the edge a cell joins only when its noise is under a threshold that falls to 0 at the soft distance. */
function place(s: BuildStep, bx: { x: number; y: number; w: number; h: number }, col: number, row: number, cols: number, rows: number): number {
  const x0 = Math.floor((bx.x / 100) * cols), x1 = Math.min(cols, Math.max(x0 + 1, Math.ceil(((bx.x + bx.w) / 100) * cols)))
  const y0 = Math.floor((bx.y / 100) * rows), y1 = Math.min(rows, Math.max(y0 + 1, Math.ceil(((bx.y + bx.h) / 100) * rows)))
  const n = noise(col, row)
  const w = x1 - x0, h = y1 - y0
  const dx = (col + 0.5 - x0) / w * 2 - 1, dy = (row + 0.5 - y0) / h * 2 - 1
  let out: number // how far outside, 0 = inside, 1 = at the soft distance
  if (s.shape === 'ellipse') out = Math.max(0, Math.sqrt(dx * dx + dy * dy) - 1) / (2 * SOFT)
  else out = Math.max(0, Math.abs(dx) - 1) / (2 * SOFT) // dx beyond 1 is in half-widths, so 2 * SOFT is SOFT of the full size
  if (s.shape !== 'ellipse') out = Math.max(out, Math.max(0, Math.abs(dy) - 1) / (2 * SOFT))
  if (out >= 1 || (out > 0 && n >= 1 - out)) return -1
  if (s.reveal === 'scatter') return n
  const pos = s.reveal === 'rows' ? (row - y0) / h : s.reveal === 'rise' ? 1 - (row - y0) / h : s.reveal === 'sweep' ? (col - x0) / w : s.shape === 'ellipse' ? Math.sqrt(dx * dx + dy * dy) : Math.max(Math.abs(dx), Math.abs(dy))
  return 0.85 * clamp01(pos) + 0.15 * n
}

function layout(cols: number, rows: number, steps: readonly BuildStep[]): Layout {
  const n = cols * rows
  const L: Layout = { owner: new Int16Array(n).fill(-1), q: new Float32Array(n), cOwner: new Int16Array(n).fill(-1), cq: new Float32Array(n), nz: new Float32Array(n), sk: new Float32Array(n) }
  for (let i = 0; i < n; i++) {
    const col = i % cols, row = (i / cols) | 0
    L.nz[i] = noise(col, row)
    L.sk[i] = 0.85 * (row / rows) + 0.15 * L.nz[i]!
  }
  const best = new Float32Array(n).fill(Infinity), cBest = new Float32Array(n).fill(Infinity)
  steps.forEach((s, k) => {
    const draw = s.kind === 'draw'
    const [o, q, a] = draw ? [L.owner, L.q, best] : [L.cOwner, L.cq, cBest]
    for (const bx of s.boxes) {
      const area = bx.w * bx.h
      const x0 = Math.floor((bx.x / 100) * cols), x1 = Math.min(cols, Math.max(x0 + 1, Math.ceil(((bx.x + bx.w) / 100) * cols)))
      const y0 = Math.floor((bx.y / 100) * rows), y1 = Math.min(rows, Math.max(y0 + 1, Math.ceil(((bx.y + bx.h) / 100) * rows)))
      const mx = Math.ceil(SOFT * (x1 - x0)), my = Math.ceil(SOFT * (y1 - y0))
      for (let row = Math.max(0, y0 - my); row < Math.min(rows, y1 + my); row++) for (let col = Math.max(0, x0 - mx); col < Math.min(cols, x1 + mx); col++) {
        const i = row * cols + col
        if (area > a[i]!) continue // the smallest box wins; a tie goes to the later section
        const v = place(s, bx, col, row, cols, rows)
        if (v < 0) continue
        a[i] = area; o[i] = k; q[i] = v
      }
    }
  })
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

/**
 * Hides the cells whose code is not typed yet and greys those not yet coloured. Mutates one moment's frame; at b.p >= 1 it leaves the picture alone.
 * flow: the whole picture fills in row order, each cell taking its colour shortly after. parts: a grey sketch of the whole picture first, then each part fills in and colours as its code is typed.
 */
export function applyBuild(frame: Pick<AsciiFrame, 'cols' | 'rows' | 'glyph' | 'rgb' | 'lum'>, b: BuildState, empty: number): void {
  if (b.p >= 1) return
  const { cols, rows, glyph, rgb, lum } = frame
  const parts = b.mode === 'parts'
  const { owner, q, cOwner, cq, nz, sk } = layoutFor(cols, rows, parts ? b.steps : [])
  const n = cols * rows
  const grey = (i: number) => { rgb[i * 3] = rgb[i * 3 + 1] = rgb[i * 3 + 2] = lum[i]! }
  if (!parts) {
    for (let i = 0; i < n; i++) {
      if (!(b.p > 0 && b.p >= 0.65 * sk[i]!)) { glyph[i] = empty; continue }
      if (!(b.p >= 0.35 + 0.65 * sk[i]!)) grey(i)
    }
    return
  }
  const skp = b.p / SKETCH_END, rest = clamp01((b.p - SKETCH_END) / (1 - SKETCH_END))
  for (let i = 0; i < n; i++) {
    const sketch = nz[i]! < SKETCH && b.p > 0 && skp >= 0.65 * sk[i]!
    const o = owner[i]!
    if (o < 0) { // the rest: drawn and coloured by scatter, a sketch cell is already drawn
      if (!(rest >= nz[i]!)) { if (sketch) grey(i); else glyph[i] = empty }
      continue
    }
    const p = b.steps[o]!.p
    if (!(p > 0 && p >= 0.6 * q[i]!)) { if (sketch) grey(i); else glyph[i] = empty; continue }
    const c = cOwner[i]!
    const coloured = c >= 0 ? b.steps[c]!.p > 0 && b.steps[c]!.p >= cq[i]! : p >= 0.3 + 0.7 * q[i]!
    if (!coloured) grey(i)
  }
}
