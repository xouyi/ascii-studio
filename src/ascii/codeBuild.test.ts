import { test, expect } from 'bun:test'
import { SKETCH, SKETCH_END, applyBuild } from './codeBuild'
import type { BuildState, BuildStep } from './codePanel'

const E = 0xffff
function frame(cols: number, rows: number) {
  const n = cols * rows
  return { cols, rows, glyph: new Uint16Array(n).fill(3), rgb: new Uint8ClampedArray(n * 3).fill(200), lum: new Uint8Array(n).fill(90) }
}
type F = ReturnType<typeof frame>
const box = (x = 0, y = 0, w = 100, h = 100) => ({ x, y, w, h })
const step = (o: Partial<BuildStep>): BuildStep => ({ boxes: [box()], shape: 'rect', reveal: 'rows', kind: 'draw', p: 0, ...o })
const run = (b: Omit<BuildState, 'mode'>, cols = 10, rows = 10) => { const f = frame(cols, rows); applyBuild(f, { ...b, mode: b.steps.length ? 'parts' : 'flow' }, E); return f }
const drawn = (f: F, col: number, row: number) => f.glyph[row * f.cols + col] !== E
const rgbAt = (f: F, col: number, row: number) => f.rgb[(row * f.cols + col) * 3]
const count = (f: F) => f.glyph.filter((g) => g !== E).length
const coloured = (f: F, col: number, row: number) => drawn(f, col, row) && rgbAt(f, col, row) === 200
/** Cells of a region that are drawn (grey or not) / drawn and coloured. */
const region = (f: F, x0: number, y0: number, x1: number, y1: number, ok: (f: F, x: number, y: number) => boolean) => { let k = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (ok(f, x, y)) k++; return k }
const greyAll = (f: F) => f.glyph.every((g, i) => g === E || f.rgb[i * 3] === 90)

test('nothing is drawn at p = 0', () => {
  expect(run({ p: 0, steps: [step({})] }).glyph.every((g) => g === E)).toBe(true)
  expect(run({ p: 0, steps: [] }).glyph.every((g) => g === E)).toBe(true)
})

test('b.p = 1 leaves the frame untouched, in both modes', () => {
  for (const steps of [[], [step({ boxes: [box(0, 0, 20, 20)], p: 0 }), step({ kind: 'colour', boxes: [box(0, 0, 10, 10)], p: 0 })]]) {
    const f = run({ p: 1, steps })
    expect(f.glyph.every((g) => g === 3)).toBe(true)
    expect(f.rgb.every((v) => v === 200)).toBe(true)
  }
})

test('flow: the picture fills continuously and is coloured without waiting for 70 %', () => {
  const half = run({ p: 0.3, steps: [] })
  expect(drawn(half, 0, 0)).toBe(true)
  expect(drawn(half, 9, 9)).toBe(false)
  expect(rgbAt(run({ p: 0.5, steps: [] }, 40, 40), 0, 0)).toBe(200)
  expect(count(run({ p: 0.65, steps: [] }))).toBe(100)
  expect(rgbAt(run({ p: 0.1, steps: [] }, 40, 40), 0, 0)).toBe(90) // drawn before it is coloured
})

test('parts: at the end of the sketch about SKETCH of all cells are there in grey, inside an unstarted part too', () => {
  const f = run({ p: SKETCH_END, steps: [step({ boxes: [box(25, 25, 50, 50)], p: 0 })] }, 40, 40)
  expect(count(f)).toBeGreaterThan(1600 * (SKETCH - 0.06))
  expect(count(f)).toBeLessThan(1600 * (SKETCH + 0.06))
  expect(region(f, 10, 10, 30, 30, drawn)).toBeGreaterThan(400 * (SKETCH - 0.1)) // no hole where the part will be
  expect(greyAll(f)).toBe(true)
  expect(count(run({ p: SKETCH_END / 3, steps: [step({ p: 0 })] }, 40, 40))).toBeLessThan(count(f) * 0.7) // the sketch comes in over time
})

test('parts: a finished part is all drawn and coloured while an unstarted one is still sketch-only', () => {
  const f = run({ p: 0.4, steps: [step({ boxes: [box(0, 0, 40, 100)], p: 1 }), step({ boxes: [box(60, 0, 40, 100)], p: 0 })] }, 40, 40)
  expect(region(f, 1, 1, 15, 39, coloured)).toBe(14 * 38)
  const open = region(f, 26, 1, 39, 39, drawn)
  expect(open).toBeGreaterThan(13 * 38 * 0.25)
  expect(open).toBeLessThan(13 * 38 * 0.5)
  expect(region(f, 26, 1, 39, 39, coloured)).toBe(0)
})

test('the smallest box owns a cell: a typed background draws around a part that has not started', () => {
  const f = run({ p: 0.5, steps: [step({ p: 1 }), step({ boxes: [box(25, 25, 50, 50)], p: 0 })] }, 40, 40)
  expect(region(f, 0, 0, 40, 5, coloured)).toBe(200)
  expect(region(f, 14, 14, 26, 26, coloured)).toBe(0)
  expect(region(f, 14, 14, 26, 26, drawn)).toBeGreaterThan(0) // the sketch
})

test('a tie goes to the later section', () => {
  const f = run({ p: SKETCH_END, steps: [step({ p: 1 }), step({ p: 0 })] }, 40, 40)
  expect(count(f)).toBeLessThan(1600 * (SKETCH + 0.06))
})

test('soft edge: a cell just outside a box joins for low noise only, a cell far outside never', () => {
  const f = run({ p: 0.0005, steps: [step({ boxes: [box(40, 0, 20, 100)], p: 1 })] }, 100, 100) // p is too small for the sketch: only owned cells show
  const col = (x: number) => region(f, x, 0, x + 1, 100, drawn)
  expect(col(50)).toBe(100)
  expect(col(39)).toBeGreaterThan(20)
  expect(col(39)).toBeLessThan(90)
  expect(col(30)).toBe(0)
  expect(col(37)).toBe(0)
  const e = run({ p: 0.0005, steps: [step({ boxes: [box(40, 20, 20, 60)], shape: 'ellipse', reveal: 'radial', p: 1 })] }, 100, 100)
  expect(region(e, 49, 49, 51, 51, drawn)).toBe(4)
  expect(region(e, 38, 48, 39, 52, drawn)).toBe(0)
})

test('reveal styles: rise and rows come in from opposite ends, sweep left to right, radial from the centre', () => {
  const at = (reveal: BuildStep['reveal']) => run({ p: 0.5, steps: [step({ reveal, p: 0.5 })] }, 40, 40)
  const rise = at('rise'), rows = at('rows'), sweep = at('sweep'), radial = at('radial')
  expect(region(rise, 0, 35, 40, 40, coloured)).toBeGreaterThan(region(rise, 0, 0, 40, 5, coloured) + 100)
  expect(region(rows, 0, 0, 40, 5, coloured)).toBeGreaterThan(region(rows, 0, 35, 40, 40, coloured) + 100)
  expect(region(sweep, 0, 0, 5, 40, coloured)).toBeGreaterThan(region(sweep, 35, 0, 40, 40, coloured) + 100)
  expect(region(radial, 18, 18, 22, 22, coloured)).toBeGreaterThan(region(radial, 0, 0, 4, 4, coloured))
  const e = run({ p: 0.5, steps: [step({ shape: 'ellipse', reveal: 'radial', p: 1 })] }, 40, 40)
  expect(coloured(e, 20, 20)).toBe(true)
})

test('scatter is deterministic and colours about half the cells at the matching progress', () => {
  const b: Omit<BuildState, 'mode'> = { p: 0.5, steps: [step({ reveal: 'scatter', p: 0.65 })] }
  const a = run(b, 40, 40), c = run(b, 40, 40)
  expect(Array.from(a.glyph)).toEqual(Array.from(c.glyph))
  expect(Array.from(a.rgb)).toEqual(Array.from(c.rgb))
  expect(region(a, 0, 0, 40, 40, coloured)).toBeGreaterThan(1600 * 0.4)
  expect(region(a, 0, 0, 40, 40, coloured)).toBeLessThan(1600 * 0.6)
})

test('a cell is grey once drawn and gets its own colour after its threshold', () => {
  const at = (p: number) => run({ p: 0.5, steps: [step({ reveal: 'sweep', p })] }, 40, 4)
  expect(region(at(0.3), 0, 0, 1, 4, drawn)).toBe(4)
  expect(rgbAt(at(0.3), 0, 0)).toBe(90)
  expect(rgbAt(at(1), 0, 0)).toBe(200)
  expect(rgbAt(at(0.5), 0, 0)).toBe(200)
})

test('a colour step overrides the automatic colouring and never colours an undrawn cell', () => {
  const col = run({ p: 0.5, steps: [step({ p: 1 }), step({ kind: 'colour', boxes: [box(0, 0, 100, 50)], p: 1 })] })
  expect(rgbAt(col, 3, 3)).toBe(200)
  expect(rgbAt(col, 3, 8)).toBe(200) // no colour step covers it: automatic, p = 1
  const grey = run({ p: 0.5, steps: [step({ p: 0.5 }), step({ kind: 'colour', boxes: [box(0, 0, 100, 50)], p: 0 })] })
  expect(rgbAt(grey, 3, 1)).toBe(90) // a colour step that has not started keeps the cell grey even if automatic colour would be due
  const none = run({ p: 0.5, steps: [step({ boxes: [box(0, 0, 100, 50)], p: 0 }), step({ kind: 'colour', p: 1 })] }, 40, 40)
  expect(region(none, 0, 20, 40, 40, drawn)).toBeGreaterThan(0) // rest cells trickle in
  expect(region(none, 0, 0, 40, 16, coloured)).toBe(0) // the part is still unstarted: not even a colour step colours it
})

test('the rest of the picture thickens steadily and is complete only at 1', () => {
  const steps = [step({ boxes: [box(0, 0, 10, 10)], p: 1 })]
  const at = (p: number) => run({ p, steps }, 40, 40)
  const early = count(at(0.1)), mid = count(at(0.3)), late = count(at(0.7))
  expect(early).toBeGreaterThan(1)
  expect(mid).toBeGreaterThan(early)
  expect(late).toBeGreaterThan(mid)
  expect(region(at(0.9), 10, 10, 40, 40, coloured)).toBeGreaterThan(region(at(0.5), 10, 10, 40, 40, coloured))
  expect(region(at(0.99), 4, 4, 40, 40, coloured)).toBeLessThan(36 * 36)
})

test('two boxes in one section both reveal', () => {
  const f = run({ p: 0.5, steps: [step({ boxes: [box(0, 0, 20, 20), box(80, 80, 20, 20)], p: 1 }), step({ boxes: [box(40, 40, 20, 20)], p: 0 })] })
  expect(coloured(f, 0, 0)).toBe(true)
  expect(coloured(f, 9, 9)).toBe(true)
})

test('the layout cache gives the same result twice and is not served for another grid', () => {
  const b: Omit<BuildState, 'mode'> = { p: 0.5, steps: [step({ reveal: 'radial', p: 0.6 })] }
  const a = run(b, 10, 10), c = run(b, 10, 10), d = run(b, 20, 6)
  expect(Array.from(a.glyph)).toEqual(Array.from(c.glyph))
  expect(d.glyph.length).toBe(120)
  expect(coloured(d, 10, 3)).toBe(true) // the centre of the wider grid
  expect(coloured(d, 0, 0)).toBe(false)
  expect(Array.from(run(b, 10, 10).glyph)).toEqual(Array.from(a.glyph))
  expect(Array.from(run(b, 10, 10).rgb)).toEqual(Array.from(a.rgb))
})
