import { test, expect } from 'bun:test'
import { applyBuild } from './codeBuild'
import type { BuildState, BuildStep } from './codePanel'

const E = 0xffff
function frame(cols: number, rows: number) {
  const n = cols * rows
  return { cols, rows, glyph: new Uint16Array(n).fill(3), rgb: new Uint8ClampedArray(n * 3).fill(200), lum: new Uint8Array(n).fill(90) }
}
const step = (o: Partial<BuildStep>): BuildStep => ({ x: 0, y: 0, w: 100, h: 100, shape: 'rect', kind: 'draw', p: 0, ...o })
const run = (b: BuildState, cols = 10, rows = 10) => { const f = frame(cols, rows); applyBuild(f, b, E); return f }
const drawn = (f: ReturnType<typeof frame>, col: number, row: number) => f.glyph[row * f.cols + col] !== E
const rgbAt = (f: ReturnType<typeof frame>, col: number, row: number) => f.rgb[(row * f.cols + col) * 3]

test('nothing is drawn at p = 0', () => {
  const f = run({ p: 0, steps: [step({})] })
  expect(f.glyph.every((g) => g === E)).toBe(true)
})

test('everything is drawn and coloured at p = 1, with or without steps', () => {
  for (const steps of [[], [step({ w: 20, h: 20, p: 0 }), step({ kind: 'colour', w: 10, h: 10, p: 0 })]]) {
    const f = run({ p: 1, steps })
    expect(f.glyph.every((g) => g === 3)).toBe(true)
    expect(f.rgb.every((v) => v === 200)).toBe(true)
  }
})

test('a rect step draws its box top to bottom and nothing outside it', () => {
  const f = run({ p: 0.5, steps: [step({ x: 20, y: 20, w: 40, h: 40, p: 0.5 })] })
  for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) {
    const inside = x >= 2 && x < 6 && y >= 2 && y < 6
    if (!inside) expect(drawn(f, x, y)).toBe(false)
    else if (y < 4) expect(drawn(f, x, y)).toBe(true)
    else if (y === 5) expect(drawn(f, x, y)).toBe(false)
  }
})

test('an ellipse step grows from its centre and stays inside the ellipse', () => {
  const steps = (p: number) => ({ p: 0.5, steps: [step({ shape: 'ellipse', x: 0, y: 0, w: 100, h: 100, p })] })
  const small = run(steps(0.3)), big = run(steps(1))
  expect(drawn(small, 5, 5)).toBe(true)
  expect(drawn(small, 0, 0)).toBe(false)
  expect(drawn(big, 0, 0)).toBe(false) // corner is outside the ellipse (and the implicit pass is not due yet)
  expect(drawn(big, 5, 0)).toBe(true)
  expect(drawn(big, 0, 5)).toBe(true)
})

test('a drawn cell is grey until a colour step passes it', () => {
  const draw = step({ p: 1 })
  const grey = run({ p: 0.5, steps: [draw] })
  expect(rgbAt(grey, 3, 3)).toBe(90)
  const col = run({ p: 0.5, steps: [draw, step({ kind: 'colour', x: 0, y: 0, w: 100, h: 50, p: 1 })] })
  expect(rgbAt(col, 3, 3)).toBe(200)
  expect(rgbAt(col, 3, 8)).toBe(90)
})

test('cells no draw step covers appear only in the 0.85 to 1 window', () => {
  const steps = [step({ w: 50, h: 50, p: 1 })]
  expect(drawn(run({ p: 0.8, steps }), 8, 8)).toBe(false)
  expect(drawn(run({ p: 0.8, steps }), 1, 1)).toBe(true)
  const late = run({ p: 0.92, steps })
  expect(drawn(late, 8, 0)).toBe(true) // early in row-major order
  expect(drawn(late, 8, 9)).toBe(false)
})

test('with no steps the picture fills top to bottom by 0.7 and is coloured at 1', () => {
  const half = run({ p: 0.35, steps: [] })
  expect(drawn(half, 0, 0)).toBe(true)
  expect(drawn(half, 9, 9)).toBe(false)
  const full = run({ p: 0.7, steps: [] })
  expect(full.glyph.every((g) => g === 3)).toBe(true)
  expect(rgbAt(full, 5, 5)).toBe(90)
  expect(rgbAt(run({ p: 0.99, steps: [] }), 0, 0)).toBe(200)
})
