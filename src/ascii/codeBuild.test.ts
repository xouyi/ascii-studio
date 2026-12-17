import { test, expect } from 'bun:test'
import { applyBuild } from './codeBuild'
import type { BuildState, BuildStep } from './codePanel'

const E = 0xffff
function frame(cols: number, rows: number) {
  const n = cols * rows
  return { cols, rows, glyph: new Uint16Array(n).fill(3), rgb: new Uint8ClampedArray(n * 3).fill(200), lum: new Uint8Array(n).fill(90) }
}
type F = ReturnType<typeof frame>
const box = (x = 0, y = 0, w = 100, h = 100) => ({ x, y, w, h })
const step = (o: Partial<BuildStep>): BuildStep => ({ boxes: [box()], shape: 'rect', reveal: 'rows', kind: 'draw', p: 0, ...o })
const run = (b: BuildState, cols = 10, rows = 10) => { const f = frame(cols, rows); applyBuild(f, b, E); return f }
const drawn = (f: F, col: number, row: number) => f.glyph[row * f.cols + col] !== E
const rgbAt = (f: F, col: number, row: number) => f.rgb[(row * f.cols + col) * 3]
const count = (f: F) => f.glyph.filter((g) => g !== E).length

test('nothing is drawn at p = 0', () => {
  expect(run({ p: 0, steps: [step({})] }).glyph.every((g) => g === E)).toBe(true)
  expect(run({ p: 0, steps: [] }).glyph.every((g) => g === E)).toBe(true)
})

test('b.p = 1 leaves the frame untouched, with or without steps', () => {
  for (const steps of [[], [step({ boxes: [box(0, 0, 20, 20)], p: 0 }), step({ kind: 'colour', boxes: [box(0, 0, 10, 10)], p: 0 })]]) {
    const f = run({ p: 1, steps })
    expect(f.glyph.every((g) => g === 3)).toBe(true)
    expect(f.rgb.every((v) => v === 200)).toBe(true)
  }
})

test('the smallest box owns a cell: a typed background draws around a section that has not started', () => {
  const f = run({ p: 0.5, steps: [step({ p: 1 }), step({ boxes: [box(40, 40, 20, 20)], p: 0 })] })
  for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) {
    const inner = x >= 4 && x < 6 && y >= 4 && y < 6
    expect(drawn(f, x, y)).toBe(!inner)
  }
  expect(drawn(run({ p: 0.5, steps: [step({ p: 1 }), step({ boxes: [box(40, 40, 20, 20)], p: 1 })] }), 5, 5)).toBe(true)
})

test('a tie goes to the later section', () => {
  const f = run({ p: 0.5, steps: [step({ p: 1 }), step({ p: 0 })] })
  expect(count(f)).toBe(0)
})

test('rise draws the bottom row before the top row; rows the other way', () => {
  const rise = run({ p: 0.5, steps: [step({ reveal: 'rise', p: 0.4 })] })
  expect(drawn(rise, 5, 9)).toBe(true)
  expect(drawn(rise, 5, 0)).toBe(false)
  const rows = run({ p: 0.5, steps: [step({ reveal: 'rows', p: 0.4 })] })
  expect(drawn(rows, 5, 0)).toBe(true)
  expect(drawn(rows, 5, 9)).toBe(false)
})

test('sweep draws the left column before the right', () => {
  const f = run({ p: 0.5, steps: [step({ reveal: 'sweep', p: 0.4 })] })
  expect(drawn(f, 0, 5)).toBe(true)
  expect(drawn(f, 9, 5)).toBe(false)
})

test('radial draws the centre before the edge, and an ellipse stays inside itself', () => {
  const f = run({ p: 0.5, steps: [step({ reveal: 'radial', p: 0.4 })] })
  expect(drawn(f, 5, 5)).toBe(true)
  expect(drawn(f, 0, 0)).toBe(false)
  const e = run({ p: 0.001, steps: [step({ shape: 'ellipse', reveal: 'radial', p: 1 })] })
  expect(drawn(e, 5, 5)).toBe(true)
  expect(drawn(e, 0, 0)).toBe(false)
})

test('scatter and the noise are deterministic and draw about half the cells at the matching progress', () => {
  const b: BuildState = { p: 0.5, steps: [step({ reveal: 'scatter', p: 0.325 })] }
  const a = run(b, 40, 40), c = run(b, 40, 40)
  expect(Array.from(a.glyph)).toEqual(Array.from(c.glyph))
  expect(count(a)).toBeGreaterThan(1600 * 0.4)
  expect(count(a)).toBeLessThan(1600 * 0.6)
  const rows = { p: 0.5, steps: [step({ p: 0.4 })] }
  expect(Array.from(run(rows).glyph)).toEqual(Array.from(run(rows).glyph))
})

test('a cell is grey once drawn and gets its own colour after its threshold', () => {
  const at = (p: number) => run({ p: 0.5, steps: [step({ reveal: 'sweep', p })] }, 40, 4)
  const early = at(0.3) // the first column is drawn, its colour (0.35 + ...) is not due
  expect(drawn(early, 0, 0)).toBe(true)
  expect(rgbAt(early, 0, 0)).toBe(90)
  expect(rgbAt(at(1), 0, 0)).toBe(200)
  expect(rgbAt(at(0.7), 0, 0)).toBe(200)
})

test('a colour step overrides the automatic colouring and never colours an undrawn cell', () => {
  const draw = step({ p: 1 })
  const col = run({ p: 0.5, steps: [draw, step({ kind: 'colour', boxes: [box(0, 0, 100, 50)], p: 1 })] })
  expect(rgbAt(col, 3, 3)).toBe(200)
  expect(rgbAt(col, 3, 8)).toBe(200) // no colour step covers it: automatic, p = 1
  const grey = run({ p: 0.5, steps: [step({ p: 0.5 }), step({ kind: 'colour', boxes: [box(0, 0, 100, 50)], p: 0 })] })
  expect(rgbAt(grey, 3, 1)).toBe(90) // a colour step that has not started keeps the cell grey even if automatic colour would be due
  const none = run({ p: 0.5, steps: [step({ boxes: [box(0, 0, 100, 50)], p: 0 }), step({ kind: 'colour', p: 1 })] })
  expect(drawn(none, 3, 8)).toBe(true) // rest cells trickle in
})

test('with no steps the picture fills continuously and is coloured without waiting for 70 %', () => {
  const half = run({ p: 0.3, steps: [] })
  expect(drawn(half, 0, 0)).toBe(true)
  expect(drawn(half, 9, 9)).toBe(false)
  expect(rgbAt(run({ p: 0.5, steps: [] }, 40, 40), 0, 0)).toBe(200)
  expect(count(run({ p: 0.65, steps: [] }))).toBe(100)
})

test('with draw steps the rest trickles in evenly over the whole video', () => {
  const steps = [step({ boxes: [box(0, 0, 10, 10)], p: 1 })]
  const early = count(run({ p: 0.1, steps }, 40, 40)), mid = count(run({ p: 0.3, steps }, 40, 40))
  expect(early).toBeGreaterThan(1)
  expect(mid).toBeGreaterThan(early)
  expect(mid).toBeLessThan(1600)
})

test('two boxes in one section both reveal', () => {
  const f = run({ p: 0.5, steps: [step({ boxes: [box(0, 0, 20, 20), box(80, 80, 20, 20)], p: 1 }), step({ boxes: [box(40, 40, 20, 20)], p: 0 })] })
  expect(drawn(f, 0, 0)).toBe(true)
  expect(drawn(f, 9, 9)).toBe(true)
})

test('the layout cache gives the same result twice and is not served for another grid', () => {
  const b: BuildState = { p: 0.5, steps: [step({ reveal: 'radial', p: 0.4 })] }
  const a = run(b, 10, 10), c = run(b, 10, 10), d = run(b, 20, 6)
  expect(Array.from(a.glyph)).toEqual(Array.from(c.glyph))
  expect(d.glyph.length).toBe(120)
  expect(drawn(d, 10, 3)).toBe(true) // the centre of the wider grid
  expect(drawn(d, 0, 0)).toBe(false)
  expect(Array.from(run(b, 10, 10).glyph)).toEqual(Array.from(a.glyph))
})
