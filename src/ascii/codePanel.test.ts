import { expect, test } from 'bun:test'
import { TYPING_END, codeAt, defaultCode, sanitizeCode, tokenize, visibleLines } from './codePanel'

const spec = { ...defaultCode(), on: true, code: 'ab\ncd' } // 5 characters with the newline

test('codeAt is off when the spec is off or missing', () => {
  expect(codeAt(null, 1, 10)).toBeNull()
  expect(codeAt({ ...spec, on: false }, 1, 10)).toBeNull()
})
test('codeAt types the code over 92 % of the timeline', () => {
  expect(codeAt(spec, 0, 10)!.shown).toBe(0)
  expect(codeAt(spec, 10 * TYPING_END, 10)!.shown).toBe(5)
  expect(codeAt(spec, 10, 10)!.shown).toBe(5)
  expect(codeAt(spec, 10 * TYPING_END * 0.4, 10)!.shown).toBe(2)
})
test('codeAt survives a zero length and odd times', () => {
  expect(codeAt(spec, 3, 0)!.shown).toBe(5)
  expect(codeAt(spec, NaN, 10)!.shown).toBe(0)
  expect(codeAt(spec, -1, 10)!.shown).toBe(0)
})
test('codeAt with empty code has no lines', () => {
  expect(codeAt({ ...spec, code: '  \n ' }, 1, 10)!.lines).toEqual([])
})
test('visibleLines keeps the typed line last and cuts it at the cursor', () => {
  const v = visibleLines(['one', 'two', 'three'], 6, 2) // 'one\ntw'
  expect(v).toEqual({ first: 0, lines: ['one', 'tw'], cursor: 1 })
  const w = visibleLines(['one', 'two', 'three'], 13, 2) // everything
  expect(w).toEqual({ first: 1, lines: ['two', 'three'], cursor: 1 })
})
test('sanitizeCode strips control characters from code but keeps newlines', () => {
  expect(sanitizeCode({ code: 'a\u0000b\u001b[0m\nc\u007f' })!.code).toBe('ab[0m\nc')
})
test('sanitizeCode clamps what a project file may carry', () => {
  const s = sanitizeCode({ on: 1, file: 'a'.repeat(200), code: 'x\n'.repeat(500), height: 900, hud: 'no' })!
  expect(s.on).toBe(true)
  expect(s.file.length).toBeLessThanOrEqual(40)
  expect(s.code.split('\n').length).toBeLessThanOrEqual(120)
  expect(s.height).toBe(50)
  expect(s.hud).toBe(true) // anything but false is on
  expect(sanitizeCode('nope')).toBeNull()
})
test('tokenize colours keywords, numbers, strings, comments and calls', () => {
  expect(tokenize('const a = rand(0.5) // hi').filter((t) => t.kind !== 'plain')).toEqual([
    { text: 'const', kind: 'keyword' },
    { text: 'rand', kind: 'call' },
    { text: '0.5', kind: 'number' },
    { text: '// hi', kind: 'comment' },
  ])
  expect(tokenize("x = 'a b'").at(-1)).toEqual({ text: "'a b'", kind: 'string' })
  expect(tokenize('').length).toBe(0)
})

test('sections are validated and sorted', () => {
  const sec = (o: object) => ({ line: 0, x: 0, y: 0, w: 50, h: 50, shape: 'rect', kind: 'draw', ...o })
  const raw = { on: true, code: 'a\nb\nc', sections: [sec({ line: 2, x: 90, w: 50, shape: 'blob', kind: '?' }), sec({ line: 0 }), sec({ line: 0, x: 5 }), sec({ line: 99, w: NaN }), 7] }
  const s = sanitizeCode(raw)!
  expect(s.build).toBe(true)
  expect(s.sections.map((x) => x.line)).toEqual([0, 2])
  expect(s.sections[1]).toMatchObject({ x: 90, w: 10, shape: 'rect', kind: 'draw' })
  expect(sanitizeCode({ ...raw, build: false })!.build).toBe(false)
  expect(sanitizeCode({ sections: Array.from({ length: 20 }, (_, i) => sec({ line: i })), code: '\n'.repeat(30) })!.sections.length).toBe(12)
})

test('codeAt gives each section its own typing progress', () => {
  const spec = { ...defaultCode(), on: true, code: 'abcd\nefgh', sections: [{ line: 0, x: 0, y: 0, w: 10, h: 10, shape: 'rect' as const, kind: 'draw' as const }, { line: 1, x: 0, y: 0, w: 10, h: 10, shape: 'rect' as const, kind: 'colour' as const }] }
  const f = codeAt(spec, 0.46, 1)!
  expect(f.shown).toBe(5)
  expect(f.build!.steps.map((s) => s.p)).toEqual([1, 0])
  expect(f.build!.p).toBeCloseTo(0.5)
  expect(codeAt({ ...spec, build: false }, 0.5, 1)!.build).toBeUndefined()
  expect(codeAt({ ...spec, code: '  ' }, 0.5, 1)!.build).toBeUndefined()
})

test('a typing time of its own: faster than the video finishes early, slower leaves the code unfinished', () => {
  expect(codeAt({ ...spec, typing: 2 }, 1, 10)!.shown).toBe(3) // half of 5, rounded
  expect(codeAt({ ...spec, typing: 2 }, 2, 10)!.shown).toBe(5)
  expect(codeAt({ ...spec, typing: 40 }, 10, 10)!.shown).toBe(1) // the video ends a quarter of the way in
  expect(sanitizeCode({ typing: -3 })!.typing).toBe(0)
  expect(sanitizeCode({ typing: 99999 })!.typing).toBe(600)
  expect(sanitizeCode({})!.typing).toBe(0) // projects saved before the field finish with the video
})

test('the picture is built by the end of the video even when the code is left unfinished', () => {
  const slow = codeAt({ ...spec, typing: 40 }, 10, 10)!
  expect(slow.shown).toBe(1)
  expect(slow.build!.p).toBe(1)
  const fast = codeAt({ ...spec, typing: 2 }, 4.6, 10)! // the code is done, the video is half way through its typing span
  expect(fast.shown).toBe(5)
  expect(fast.build!.p).toBeCloseTo(0.5)
})
