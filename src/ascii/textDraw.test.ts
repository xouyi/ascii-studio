import { expect, test } from 'bun:test'
import { layoutText } from './textDraw'
import { TEXT_DEFAULTS } from './textStyle'

/** 0.5 px of width per character per px of font size. */
const measure = (text: string, px: number) => [...text].length * px * 0.5
const base = { ...TEXT_DEFAULTS, size: 10, lineHeight: 100, spacing: 0, boxOn: false, align: 'center' as const, upper: false }
// A 200 px high picture: the font is 20 px, a character is 10 px wide.

test('one line: width from the measure, height one line', () => {
  const L = layoutText({ ...base, text: 'abcd' }, 400, 200, measure)
  expect([L.px, L.w, L.h]).toEqual([20, 40, 20])
  expect(L.lines).toEqual([{ text: 'abcd', x: -20, y: 0, w: 40 }])
})

test('two lines: the block is as wide as the longest and twice as high, lines sit around the centre', () => {
  const L = layoutText({ ...base, text: 'ab\nabcdef' }, 400, 200, measure)
  expect([L.w, L.h]).toEqual([60, 40])
  expect(L.lines.map((l) => l.y)).toEqual([-10, 10])
})

test('alignment moves the shorter line inside the block', () => {
  const at = (align: 'left' | 'center' | 'right') => layoutText({ ...base, align, text: 'ab\nabcdef' }, 400, 200, measure).lines[0]!.x
  expect([at('left'), at('center'), at('right')]).toEqual([-30, -10, 10])
})

test('letter spacing widens a line by (characters - 1) gaps, line height spreads the lines', () => {
  const L = layoutText({ ...base, text: 'abcd', spacing: 10 }, 400, 200, measure)
  expect(L.w).toBe(40 + 3 * 2)
  const T = layoutText({ ...base, text: 'a\nb', lineHeight: 150 }, 400, 200, measure)
  expect([T.h, T.lines[1]!.y - T.lines[0]!.y]).toEqual([60, 30])
})

test('uppercase is what gets measured; the box adds padding on every side', () => {
  const seen: string[] = []
  layoutText({ ...base, text: 'abc', upper: true }, 400, 200, (t, px) => (seen.push(t), measure(t, px)))
  expect(seen).toEqual(['ABC'])
  const L = layoutText({ ...base, text: 'abcd', boxOn: true, boxPad: 50 }, 400, 200, measure)
  expect([L.pad, L.w, L.h]).toEqual([10, 60, 40])
})

test('the size follows the picture height, not its width', () => {
  expect(layoutText({ ...base, text: 'ab' }, 100, 400, measure).px).toBe(40)
})
