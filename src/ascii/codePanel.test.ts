import { expect, test } from 'bun:test'
import { MAX_BOXES, MIN_BOX, TYPING_END, addBox, moveBox, patchSection, primaryAction, removeBox, resizeBox, codeAt, defaultCode, hasParts, isAiCode, sanitizeCode, tokenize, visibleLines } from './codePanel'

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
  const box = { x: 0, y: 0, w: 50, h: 50 }
  const sec = (o: object) => ({ name: 'p', line: 0, boxes: [box], shape: 'rect', reveal: 'rise', kind: 'draw', ...o })
  const raw = { on: true, code: 'a\nb\nc', sections: [sec({ line: 2, boxes: [{ ...box, x: 90 }], shape: 'blob', reveal: '?', kind: '?' }), sec({ line: 0 }), sec({ line: 0, reveal: 'sweep' }), sec({ line: 99, boxes: [{ ...box, w: NaN }] }), 7] }
  const s = sanitizeCode(raw)!
  expect(s.buildMode).toBe('flow') // sections or not, the old default is the flow
  expect(s.sections.map((x) => x.line)).toEqual([0, 2])
  expect(s.sections[0]!.reveal).toBe('rise')
  expect(s.sections[1]).toMatchObject({ boxes: [{ x: 90, w: 10 }], shape: 'rect', reveal: 'rows', kind: 'draw' })
  expect(sanitizeCode({ ...raw, build: false })!.buildMode).toBe('off')
  expect(sanitizeCode({ ...raw, build: true })!.buildMode).toBe('flow')
  expect(sanitizeCode({ ...raw, buildMode: 'parts' })!.buildMode).toBe('parts')
  expect(sanitizeCode({ ...raw, buildMode: 'x', build: false })!.buildMode).toBe('flow')
  expect(sanitizeCode({ sections: Array.from({ length: 20 }, (_, i) => sec({ line: i })), code: '\n'.repeat(30) })!.sections.length).toBe(12)
})

test('old saved sections (x, y, w, h on the section) become one box; no usable box means the whole picture; at most 4 boxes', () => {
  const s = sanitizeCode({ code: 'a\nb', sections: [{ line: 0, x: 10, y: 20, w: 30, h: 40, shape: 'ellipse', kind: 'draw' }, { line: 1, boxes: [null, 'x'], kind: 'draw' }] })!.sections
  expect(s[0]).toEqual({ name: 'part_1', on: true, line: 0, boxes: [{ x: 10, y: 20, w: 30, h: 40 }], shape: 'ellipse', reveal: 'radial', kind: 'draw' })
  expect(s[1]!.boxes).toEqual([{ x: 0, y: 0, w: 100, h: 100 }])
  const many = Array.from({ length: 7 }, (_, i) => ({ x: i, y: 0, w: 5, h: 5 }))
  expect(sanitizeCode({ code: 'a', sections: [{ line: 0, boxes: many }] })!.sections[0]!.boxes.length).toBe(4)
})

test('theme: a known id or the default', () => {
  expect(sanitizeCode({ theme: 'nord' })!.theme).toBe('nord')
  expect(sanitizeCode({ theme: 'nope' })!.theme).toBe('midnight')
  expect(sanitizeCode({})!.theme).toBe('midnight')
  expect(codeAt({ ...spec, theme: 'dracula' }, 1, 10)!.theme).toBe('dracula')
})

const sq = (line: number, kind: 'draw' | 'colour' = 'draw') => ({ name: 'p', on: true, line, boxes: [{ x: 0, y: 0, w: 10, h: 10 }], shape: 'rect' as const, reveal: 'rows' as const, kind })

test('codeAt gives each section its own typing progress', () => {
  const spec = { ...defaultCode(), on: true, code: 'abcd\nefgh', buildMode: 'parts' as const, sections: [sq(0), sq(1, 'colour')] }
  const f = codeAt(spec, 0.46, 1)!
  expect(f.shown).toBe(5)
  expect(f.build!.steps.map((s) => s.p)).toEqual([1, 0])
  expect(f.build!.p).toBeCloseTo(0.5)
  expect(codeAt({ ...spec, buildMode: 'off' }, 0.5, 1)!.build).toBeUndefined()
  expect(codeAt({ ...spec, code: '  ' }, 0.5, 1)!.build).toBeUndefined()
})

test('the first section starts at progress 0 (lines before it count) and the last ends at 1', () => {
  const spec = { ...defaultCode(), on: true, code: 'import a\nconst b\ndraw1\ndraw2', buildMode: 'parts' as const, sections: [sq(2), sq(3)] }
  const at = (t: number) => codeAt(spec, t, 1)!.build!.steps.map((s) => s.p)
  expect(at(0)).toEqual([0, 0])
  expect(at(0.1)[0]).toBeGreaterThan(0) // imports are not dead time
  expect(at(0.92)).toEqual([1, 1])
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

test('the frame can be posted to a worker even when the spec is a reactive proxy', () => {
  const wrap = <T extends object>(o: T): T => new Proxy(o, {})
  const box = wrap({ x: 10, y: 10, w: 20, h: 20 })
  const section = wrap({ name: 'p', on: true, line: 0, boxes: wrap([box]), shape: 'rect' as const, reveal: 'rows' as const, kind: 'draw' as const })
  const frame = codeAt(wrap({ ...spec, buildMode: 'parts' as const, sections: wrap([section]) }), 1, 10)!
  expect(() => structuredClone(frame)).not.toThrow()
  expect(structuredClone(frame).build!.steps[0]!.boxes).toEqual([{ x: 10, y: 10, w: 20, h: 20 }])
})

test('build modes: off has no build, flow has no steps, parts has the sections that are on; parts without parts is flow', () => {
  const two = { ...defaultCode(), on: true, code: 'abcd\nefgh', sections: [sq(0), { ...sq(1), on: false }] }
  expect(codeAt({ ...two, buildMode: 'off' }, 0.5, 1)!.build).toBeUndefined()
  expect(codeAt({ ...two, buildMode: 'flow' }, 0.5, 1)!.build).toMatchObject({ mode: 'flow', steps: [] })
  const parts = codeAt({ ...two, buildMode: 'parts' }, 0.5, 1)!.build!
  expect(parts.mode).toBe('parts')
  expect(parts.steps.length).toBe(1)
  const none = { ...two, buildMode: 'parts' as const, sections: [{ ...sq(0), on: false }] }
  expect(hasParts(none)).toBe(false)
  expect(codeAt(none, 0.5, 1)!.build).toMatchObject({ mode: 'flow', steps: [] })
  expect(none.buildMode).toBe('parts')
  expect(hasParts(two)).toBe(true)
})

test('section names and the kept AI result are validated', () => {
  const s = sanitizeCode({ code: 'a\nb', sections: [{ line: 0, name: '  \u0000 a very long name that goes past the cap  ', on: false }, { line: 1 }], ai: { file: 'x.ts', code: 'a\nb', sections: [{ line: 0, name: 'moon' }], model: 'm'.repeat(200), at: NaN } })!
  expect(s.sections[0]).toMatchObject({ name: 'a very long name that go', on: false })
  expect(s.sections[1]).toMatchObject({ name: 'part_2', on: true })
  expect(s.ai!.model.length).toBe(80)
  expect(s.ai!.at).toBe(0)
  expect(s.ai!.sections[0]!.name).toBe('moon')
  const kept = { ...s, sections: s.ai!.sections }
  expect(isAiCode(kept)).toBe(true)
  expect(isAiCode(s)).toBe(false) // same code, other parts
  expect(isAiCode({ ...kept, code: 'a' })).toBe(false)
  for (const ai of [null, 5, {}, { code: 3 }, { code: '  ' }]) expect(sanitizeCode({ ai })!.ai).toBeNull()
  expect(sanitizeCode({})!.ai).toBeNull()
})

test('primaryAction: generate, regenerate, use the kept AI code', () => {
  const ai = { file: 'a.ts', code: 'x', sections: [], model: 'm', at: 1 }
  expect(primaryAction(defaultCode())).toBe('generate')
  expect(primaryAction({ ...defaultCode(), code: 'x', ai })).toBe('regenerate')
  expect(primaryAction({ ...defaultCode(), code: 'edited', ai })).toBe('use-ai')
  expect(primaryAction({ ...defaultCode(), code: 'x', ai, sections: [sq(0)] })).toBe('use-ai') // same code, parts changed
})

test('box editing: move and resize stay inside the picture and keep a minimum size', () => {
  const b = { x: 10, y: 10, w: 20, h: 20 }
  expect(moveBox(b, -50, 90)).toEqual({ x: 0, y: 80, w: 20, h: 20 })
  expect(resizeBox(b, 'se', 500, 500)).toEqual({ x: 10, y: 10, w: 90, h: 90 })
  expect(resizeBox(b, 'nw', -50, -50)).toEqual({ x: 0, y: 0, w: 30, h: 30 })
  expect(resizeBox(b, 'se', -50, -50)).toEqual({ x: 10, y: 10, w: MIN_BOX, h: MIN_BOX })
  expect(resizeBox(b, 'nw', 50, 50)).toEqual({ x: 28, y: 28, w: MIN_BOX, h: MIN_BOX })
  expect(resizeBox(b, 'ne', 5, -5)).toEqual({ x: 10, y: 5, w: 25, h: 25 })
})

test('box editing: add up to MAX_BOXES, never remove the last, never edit in place', () => {
  let boxes = [{ x: 0, y: 0, w: 100, h: 100 }]
  expect(removeBox(boxes, 0)).toBe(boxes)
  for (let i = 0; i < 10; i++) boxes = addBox(boxes)
  expect(boxes.length).toBe(MAX_BOXES)
  expect(boxes[1]).toEqual({ x: 40, y: 40, w: 20, h: 20 })
  expect(removeBox(boxes, 1).length).toBe(MAX_BOXES - 1)
  const secs = sanitizeCode({ code: 'a\nb', sections: [{ line: 0 }, { line: 1 }] })!.sections
  const next = patchSection(secs, 1, { on: false })
  expect(next[1]!.on).toBe(false)
  expect(secs[1]!.on).toBe(true)
})
