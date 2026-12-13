import { expect, test } from 'bun:test'
import { newTextRegion, overlaysAt, sanitizeTextRegions, type TextRegion } from './regions'
import { animState, stampTexts, textChars, type TextOverlay } from './textOverlay'
import { TEXT_DEFAULTS, TEXT_FONTS } from './textStyle'

const frame = (cols: number, rows: number) => ({ cols, rows, glyph: new Uint16Array(cols * rows) })
const ov = (text: string, shown = 99, x = 50, y = 50): TextOverlay => ({ ...TEXT_DEFAULTS, mode: 'grid', text, x, y, shown, alpha: 1, rise: 0 })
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
  const r: TextRegion = { id: 'a', name: '', start: 0, end: 10, fadeIn: 10, fadeOut: 0, enabled: true, toEnd: false, ...TEXT_DEFAULTS, mode: 'grid', text: 'abcd', y: 50 }
  const shown = (t: number) => overlaysAt([r], t, 10)[0]?.shown ?? 0
  expect(shown(0)).toBe(0)
  expect(shown(5)).toBe(2)
  expect(shown(9.999)).toBe(4)
  expect(draw(frame(10, 1), [ov('abcd', 2)])).toBe('...ab.....')
})

test('sanitizer: long text is cut, control characters go, a bad colour falls back', () => {
  const [r] = sanitizeTextRegions([{ start: 0, end: 5, text: 'x'.repeat(400) + '\u0007', color: 'red', x: 500, y: -4 }])
  expect(r!.text.length).toBe(300)
  expect(r!.color).toBe('#ffffff')
  expect([r!.x, r!.y]).toEqual([100, 0])
  expect(sanitizeTextRegions([{ start: 0, end: 5, text: 'a\nb\nc\nd\ne\nf\ng\r' }])[0]!.text).toBe('a\nb\nc\nd\ne\nf')
})

test('sanitizer: an old region without a mode is a grid text, a new default region is an overlay', () => {
  expect(sanitizeTextRegions([{ start: 0, end: 5, text: 'a', x: 20, y: 30, color: '#ff0000' }])[0]).toMatchObject({ mode: 'grid', x: 20, y: 30, color: '#ff0000', size: 6, font: 'sans' })
  const base = { id: 'a', name: '', start: 0, end: 5, fadeIn: 0, fadeOut: 0, enabled: true, toEnd: false }
  const fresh = newTextRegion(base)
  expect(fresh.mode).toBe('overlay')
  expect(sanitizeTextRegions([fresh])[0]).toEqual(fresh)
})

test('sanitizer: out-of-range numbers clamp, bad numbers and unknown choices fall back', () => {
  const [r] = sanitizeTextRegions([{ start: 0, end: 5, mode: 'overlay', size: 99, opacity: -5, spacing: 'wide', lineHeight: 10, outlineWidth: 50, shadowBlur: 500, shadowOffset: 90, boxPad: 1e9, rotation: 400, font: 'comic', animIn: 'spin', animOut: 'slide', align: 'justify', boxColor: 'blue' }])
  expect(r).toMatchObject({ mode: 'overlay', size: 40, opacity: 0, spacing: 0, lineHeight: 80, outlineWidth: 20, shadowBlur: 100, shadowOffset: 50, boxPad: 100, rotation: 180 })
  expect([r!.font, r!.animIn, r!.animOut, r!.align, r!.boxColor]).toEqual(['sans', 'fade', 'slide', 'center', '#000000'])
  expect(TEXT_FONTS.map((f) => f.id)).toContain('monospace')
})

test('animation state: fade, typewriter, slide and none at progress 0, 0.5 and 1', () => {
  const at = (k: Parameters<typeof animState>[0], p: number) => animState(k, p, 10)
  expect([0, 0.5, 1].map((p) => at('fade', p).alpha)).toEqual([0, 0.5, 1])
  expect([0, 0.5, 1].map((p) => at('typewriter', p).shown)).toEqual([0, 5, 10])
  expect(at('typewriter', 0.5).alpha).toBe(1)
  expect([0, 0.5, 1].map((p) => at('slide', p).rise)).toEqual([1, 0.5, 0])
  expect([0, 0.5, 1].map((p) => at('slide', p).alpha)).toEqual([0, 0.5, 1])
  expect([0, 0.5, 1].map((p) => at('none', p))).toEqual([{ alpha: 1, shown: 10, rise: 0 }, { alpha: 1, shown: 10, rise: 0 }, { alpha: 1, shown: 10, rise: 0 }])
})

test('overlaysAt: an overlay text animates in and out, and "none" is there from the first instant', () => {
  const base = { id: 'a', name: '', start: 0, end: 10, fadeIn: 2, fadeOut: 2, enabled: true, toEnd: false }
  const r: TextRegion = { ...base, ...TEXT_DEFAULTS, text: 'abcd', animIn: 'fade', animOut: 'typewriter' }
  const at = (t: number, x = r) => overlaysAt([x], t, 10)[0]
  expect(at(1)!.alpha).toBe(0.5)
  expect(at(5)).toMatchObject({ alpha: 1, shown: 4, rise: 0 })
  expect(at(9)).toMatchObject({ alpha: 1, shown: 2 })
  expect(at(0)!.alpha).toBe(0)
  expect(at(0, { ...r, animIn: 'none' })).toMatchObject({ alpha: 1, shown: 4 })
})

test('sanitizer: an overlapping second region is trimmed to start where the first ends', () => {
  const list = sanitizeTextRegions([{ start: 0, end: 5, text: 'a' }, { start: 3, end: 8, text: 'b' }, { start: 4, end: 4.1, text: 'c' }])
  expect(list.map((r) => [r.start, r.end])).toEqual([[0, 5], [5, 8]])
  expect(sanitizeTextRegions(undefined)).toEqual([])
})
