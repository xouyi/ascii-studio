import { expect, test } from 'bun:test'
import { CODE_PROMPT, GRID_STEP, PARTS_PROMPT, buildRequest, errorText, parseCode, readReply } from './codeGen'

test('parseCode reads plain JSON, fenced JSON and JSON inside prose', () => {
  const want = { file: 'rt_tree.ts', code: 'const a = 1', sections: [] }
  expect(parseCode('{"file":"rt_tree.ts","code":"const a = 1"}')).toEqual(want)
  expect(parseCode('```json\n{"file":"rt_tree.ts","code":"const a = 1"}\n```')).toEqual(want)
  expect(parseCode('Here you go: {"file":"rt_tree.ts","code":"const a = 1"} enjoy')).toEqual(want)
})
test('parseCode rejects what it cannot use', () => {
  expect(parseCode('sorry, I cannot')).toBeNull()
  expect(parseCode('{"file":"a.ts"}')).toBeNull()
  expect(parseCode('{"file":"a.ts","code":"   "}')).toBeNull()
  expect(parseCode('{"file":"a.ts","code":"cut off')).toBeNull()
})
test('parseCode: the code-only reply joins the code and has no sections', () => {
  const out = parseCode('{"file":"sun.ts","sections":[{"name":"sky","code":"const a = 1\\n"},{"name":"moon","code":"const b = 2"}]}')!
  expect(out.code).toBe('const a = 1\n\nconst b = 2')
  expect(out.sections).toEqual([])
})
test('parseCode joins sections, carries boxes and reveal, and gives each its line', () => {
  const reply = JSON.stringify({ file: 'sun.ts', sections: [
    { name: 'sky', boxes: [{ x: 0, y: 0, w: 100, h: 100 }], shape: 'rect', reveal: 'sweep', kind: 'draw', code: 'const a = 1\nconst b = 2\n' },
    { name: 'junk', boxes: [], code: '  ' },
    { name: 'trees', boxes: [{ x: 5, y: 40, w: 10, h: 40 }, { x: 80, y: 42, w: 12, h: 38 }, { x: 'a' }, 3, { x: 1, y: 1, w: 1, h: 1 }, { x: 2, y: 2, w: 1, h: 1 }], shape: 'rect', reveal: 'rise', kind: 'colour', code: 'const c = 3' },
    { name: 'odd name \u0000 that is far too long', boxes: 'no', x: 'a', y: 5, w: 1, h: 1, shape: 'ellipse', reveal: 'zoom', kind: 'x', code: 'let d' },
    { name: 'old', x: 10, y: 20, w: 30, h: 40, code: 'let e' },
    { name: 'no_box', code: 'let f' },
  ] })
  const out = parseCode(`ok ${reply}`)!
  expect(out.code).toBe('const a = 1\nconst b = 2\n\nconst c = 3\n\nlet d\n\nlet e\n\nlet f')
  expect(out.sections.map((s) => s.line)).toEqual([0, 3, 7])
  expect(out.sections[0]).toEqual({ name: 'sky', on: true, line: 0, boxes: [{ x: 0, y: 0, w: 100, h: 100 }], shape: 'rect', reveal: 'sweep', kind: 'draw' })
  expect(out.sections[1]).toEqual({ name: 'trees', on: true, line: 3, boxes: [{ x: 5, y: 40, w: 10, h: 40 }, { x: 80, y: 42, w: 12, h: 38 }], shape: 'rect', reveal: 'rise', kind: 'colour' })
  expect(out.sections[2]).toEqual({ name: 'old', on: true, line: 7, boxes: [{ x: 10, y: 20, w: 30, h: 40 }], shape: 'rect', reveal: 'rows', kind: 'draw' })
  expect(out.code.split('\n')[out.sections[1]!.line]).toBe('const c = 3')
})
test('parseCode: a later section whose only box is most of the picture loses its part, not its code', () => {
  const out = parseCode(JSON.stringify({ file: 'a.ts', sections: [
    { name: 'sky', boxes: [{ x: 0, y: 0, w: 100, h: 100 }], code: 'a' },
    { name: 'vague', boxes: [{ x: 5, y: 5, w: 90, h: 90 }], code: 'b' },
    { name: 'wide', boxes: [{ x: 5, y: 5, w: 90, h: 90 }, { x: 0, y: 0, w: 5, h: 5 }], code: 'c' },
    { name: 'house', boxes: [{ x: 30, y: 40, w: 20, h: 30 }], code: 'd' },
  ] }))!
  expect(out.code).toBe('a\n\nb\n\nc\n\nd')
  expect(out.sections.map((s) => s.name)).toEqual(['sky', 'wide', 'house'])
  expect(out.sections[2]!.line).toBe(6)
})
test('parseCode keeps whole sections within the line limit', () => {
  const sec = (i: number) => ({ name: `s${i}`, boxes: [{ x: 5, y: 5, w: 20, h: 20 }], code: Array.from({ length: 14 }, (_, k) => `l${i}_${k}`).join('\n') })
  const out = parseCode(JSON.stringify({ file: 'a.ts', sections: Array.from({ length: 10 }, (_, i) => sec(i)) }))!
  const lines = out.code.split('\n')
  expect(lines.length).toBeLessThanOrEqual(120)
  expect(out.sections.length).toBe(8)
  expect(new Set(out.sections.map((s) => s.line)).size).toBe(8)
  out.sections.forEach((s, i) => expect(lines[s.line]).toBe(`l${i}_0`))
  expect(lines[lines.length - 1]).toBe('l7_13')
  const big = parseCode(JSON.stringify({ file: 'a.ts', sections: [{ name: 'a', boxes: [{ x: 0, y: 0, w: 100, h: 100 }], code: Array(200).fill('x').join('\n') }, { name: 'b', boxes: [{ x: 1, y: 1, w: 5, h: 5 }], code: 'y' }] }))!
  expect(big.code.split('\n').length).toBe(120)
  expect(big.sections.length).toBe(1)
})
test('parseCode measures a box clamped to the picture', () => {
  const out = parseCode(JSON.stringify({ file: 'a.ts', sections: [{ name: 'a', boxes: [{ x: 0, y: 0, w: 100, h: 100 }], code: 'a' }, { name: 'wide', boxes: [{ x: 50, y: 0, w: 200, h: 50 }], code: 'b' }] }))!
  expect(out.sections.map((s) => s.name)).toEqual(['a', 'wide'])
})
test('both prompts name their JSON shape; the grid prompt names the grid step', () => {
  expect(CODE_PROMPT).toContain('"sections"')
  expect(CODE_PROMPT).not.toContain('"boxes"')
  expect(PARTS_PROMPT).toContain('"boxes"')
  expect(PARTS_PROMPT).toContain('"reveal"')
  expect(PARTS_PROMPT).toContain(`every ${GRID_STEP} %`)
  expect(GRID_STEP).toBe(10)
  expect(CODE_PROMPT).toContain('estimated by eye')
  expect(PARTS_PROMPT).not.toContain('estimated by eye')
  expect(PARTS_PROMPT).not.toContain('"colour"')
  for (const p of [CODE_PROMPT, PARTS_PROMPT]) { expect(p).toContain('8 to 12 lines'); expect(p).toContain('the list is only for you') }
  expect(String(buildRequest({ provider: 'openai', key: 'k', model: 'm' }, 'A', true).init.body)).toContain('thin grid')
  expect(String(buildRequest({ provider: 'anthropic', key: 'k', model: 'm' }, 'A').init.body)).not.toContain('thin grid')
})
test('parseCode needs usable code in at least one section', () => {
  expect(parseCode('{"file":"a.ts","sections":[{"x":1,"code":""},5,null]}')).toBeNull()
  expect(parseCode('{"file":"a.ts","sections":[]}')).toBeNull()
})
test('the key goes only to the provider, in a header', () => {
  const a = buildRequest({ provider: 'anthropic', key: 'KEY-A', model: 'm' }, 'AAAA')
  expect(new URL(a.url).host).toBe('api.anthropic.com')
  expect(String(a.init.body)).not.toContain('KEY-A')
  expect(a.url).not.toContain('KEY-A')
  expect((a.init.headers as Record<string, string>)['x-api-key']).toBe('KEY-A')
  const o = buildRequest({ provider: 'openai', key: 'KEY-O', model: 'm' }, 'AAAA')
  expect(new URL(o.url).host).toBe('api.openai.com')
  expect(String(o.init.body)).not.toContain('KEY-O')
  expect(o.url).not.toContain('KEY-O')
  expect((o.init.headers as Record<string, string>).Authorization).toBe('Bearer KEY-O')
  expect(String(o.init.body)).toContain('data:image/jpeg;base64,AAAA')
})
test('readReply finds the text of each provider', () => {
  expect(readReply('anthropic', { content: [{ type: 'text', text: 'hi' }] })).toBe('hi')
  expect(readReply('anthropic', { content: [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: 'a' }, { type: 'text', text: 'b' }] })).toBe('ab')
  expect(readReply('openai', { choices: [{ message: { content: 'hi' } }] })).toBe('hi')
  expect(readReply('openai', {})).toBe('')
  expect(readReply('anthropic', null)).toBe('')
})
test('errorText names the cause', () => {
  expect(errorText(401)).toBe('The API key was not accepted.')
  expect(errorText(403)).toBe('The API key was not accepted.')
  expect(errorText(429)).toBe('The provider is rate limiting this key. Try again in a moment.')
  expect(errorText(500)).toBe('The provider had an error. Try again.')
  expect(errorText(400)).toBe('The provider rejected the request. Check the model name.')
  expect(errorText(404)).toBe('The provider rejected the request. Check the model name.')
})

import { loadAiConfig, wasRefused, defaultAiConfig, DEFAULT_MODELS as MODELS } from './codeGen'

test('loadAiConfig: junk, wrong types and unknown providers fall back', () => {
  for (const raw of [null, '', 'nope', '[]', '{}', '{"provider":"gemini","key":"k","model":"m"}']) expect(loadAiConfig(raw)).toEqual(defaultAiConfig())
  const bad = loadAiConfig('{"provider":"openai","keys":{"openai":5,"anthropic":"a"},"models":{"openai":{}}}')
  expect(bad).toEqual({ provider: 'openai', keys: { anthropic: 'a', openai: '' }, models: { ...MODELS }, parts: false })
  expect(loadAiConfig(JSON.stringify({ provider: 'openai', keys: { openai: 'k'.repeat(301) }, models: { openai: 'm' } })).keys.openai).toBe('')
})

test('loadAiConfig: a valid record round-trips', () => {
  const c = { provider: 'openai' as const, keys: { anthropic: 'sk-ant', openai: 'sk-test' }, models: { anthropic: 'x', openai: 'my-model' }, parts: true }
  expect(loadAiConfig(JSON.stringify(c))).toEqual(c)
  expect(loadAiConfig(JSON.stringify({ ...c, parts: 'yes' })).parts).toBe(false)
  const { parts: _, ...old } = c
  expect(loadAiConfig(JSON.stringify(old)).parts).toBe(false)
})

test('loadAiConfig: the old one-key shape moves under its own provider only', () => {
  const c = loadAiConfig('{"provider":"anthropic","key":"sk-ant","model":"old-model"}')
  expect(c).toEqual({ provider: 'anthropic', keys: { anthropic: 'sk-ant', openai: '' }, models: { anthropic: 'old-model', openai: MODELS.openai }, parts: false })
})

test('switching provider never exposes the other provider\'s key', () => {
  const c = loadAiConfig('{"provider":"anthropic","key":"sk-ant","model":"m"}')
  c.provider = 'openai'
  expect(c.keys[c.provider]).toBe('')
  expect(c.models[c.provider]).toBe(MODELS.openai)
})

test('wasRefused reads each provider\'s refusal signal', () => {
  expect(wasRefused('anthropic', { stop_reason: 'refusal' })).toBe(true)
  expect(wasRefused('anthropic', { stop_reason: 'end_turn' })).toBe(false)
  expect(wasRefused('openai', { choices: [{ message: { content: null, refusal: 'I cannot' } }] })).toBe(true)
  expect(wasRefused('openai', { choices: [{ message: { content: 'x', refusal: null } }] })).toBe(false)
  expect(wasRefused('openai', { stop_reason: 'refusal' })).toBe(false)
})

test('each provider offers its default model first, and no model twice', async () => {
  const { DEFAULT_MODELS: d, MODEL_OPTIONS: o } = await import('./codeGen')
  for (const p of ['anthropic', 'openai'] as const) {
    expect(o[p][0]!.value).toBe(d[p])
    expect(new Set(o[p].map((m) => m.value)).size).toBe(o[p].length)
  }
})
