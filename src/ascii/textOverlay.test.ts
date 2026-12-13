import { expect, test } from 'bun:test'
import { overlaysAt, sanitizeTextRegions, type TextRegion } from './regions'
import { stampTexts, textChars, type TextOverlay } from './textOverlay'

const frame = (cols: number, rows: number) => ({ cols, rows, glyph: new Uint16Array(cols * rows) })
const ov = (text: string, shown = 99, x = 50, y = 50): TextOverlay => ({ text, x, y, color: '#ffffff', shown })
/** The drawn characters of a stamped frame ('.' = untouched), rows joined by newlines; the text's glyphs start at index 1. */
const draw = (f: ReturnType<typeof frame>, texts: TextOverlay[]) => {
  stampTexts(f, texts, 1)
  const chars = textChars(texts)
  const rows: string[] = []
  for (let y = 0; y < f.rows; y++) rows.push(Array.from({ length: f.cols }, (_, x) => (f.glyph[y * f.cols + x]! > 0 ? chars[f.glyph[y * f.cols + x]! - 1] : '.')).join(''))
  return rows.join('\n')
}

test('text is centred on x / y', () => {
  expect(draw(frame(10, 3), [ov('abcd')])).toBe('..........\n...abcd...\n..........')
})

test('text is clipped at the right edge', () => {
  expect(draw(frame(10, 1), [ov('abcd', 99, 100, 50)])).toBe('........ab')
})

test('a space leaves the cell untouched', () => {
  const f = frame(10, 1)
  f.glyph.fill(0)
  expect(draw(f, [ov('a b')])).toBe('....a.b...')
})

test('two lines are centred around y', () => {
  expect(draw(frame(8, 4), [ov('ab\ncd')])).toBe('........\n...ab...\n...cd...\n........')
})

test('the typewriter shows ceil(weight * length) characters', () => {
  const r: TextRegion = { id: 'a', name: '', start: 0, end: 10, fadeIn: 10, fadeOut: 0, enabled: true, toEnd: false, text: 'abcd', x: 50, y: 50, color: '#ffffff' }
  const shown = (t: number) => overlaysAt([r], t, 10)[0]?.shown ?? 0
  expect(shown(0)).toBe(0)
  expect(shown(5)).toBe(2)
  expect(shown(9.999)).toBe(4)
  expect(draw(frame(10, 1), [ov('abcd', 2)])).toBe('...ab.....')
})

test('sanitizer: long text is cut, control characters go, a bad colour falls back', () => {
  const [r] = sanitizeTextRegions([{ start: 0, end: 5, text: 'x'.repeat(200) + '\u0007', color: 'red', x: 500, y: -4 }])
  expect(r!.text.length).toBe(120)
  expect(r!.color).toBe('#ffffff')
  expect([r!.x, r!.y]).toEqual([100, 0])
  expect(sanitizeTextRegions([{ start: 0, end: 5, text: 'a\nb\nc\nd\r' }])[0]!.text).toBe('a\nb\nc')
})

test('sanitizer: an overlapping second region is trimmed to start where the first ends', () => {
  const list = sanitizeTextRegions([{ start: 0, end: 5, text: 'a' }, { start: 3, end: 8, text: 'b' }, { start: 4, end: 4.1, text: 'c' }])
  expect(list.map((r) => [r.start, r.end])).toEqual([[0, 5], [5, 8]])
  expect(sanitizeTextRegions(undefined)).toEqual([])
})
