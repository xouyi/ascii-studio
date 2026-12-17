import { expect, test } from 'bun:test'
import { buildRequest, errorText, parseCode, readReply } from './codeGen'

test('parseCode reads plain JSON, fenced JSON and JSON inside prose', () => {
  const want = { file: 'rt_tree.ts', code: 'const a = 1' }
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

import { loadAiConfig, withProvider, defaultAiConfig, DEFAULT_MODELS as MODELS } from './codeGen'

test('loadAiConfig: junk, wrong types and unknown providers fall back', () => {
  for (const raw of [null, '', 'nope', '[]', '{}', '{"provider":"gemini","key":"k","model":"m"}']) expect(loadAiConfig(raw)).toEqual(defaultAiConfig())
  expect(loadAiConfig('{"provider":"openai","key":5,"model":{}}')).toEqual({ provider: 'openai', key: '', model: MODELS.openai })
  expect(loadAiConfig(JSON.stringify({ provider: 'openai', key: 'k'.repeat(301), model: 'm' }))).toEqual({ provider: 'openai', key: '', model: 'm' })
})

test('loadAiConfig: a valid record round-trips', () => {
  const c = { provider: 'openai' as const, key: 'sk-test', model: 'my-model' }
  expect(loadAiConfig(JSON.stringify(c))).toEqual(c)
})

test('withProvider sets that provider\'s default model and keeps the key', () => {
  expect(withProvider({ provider: 'anthropic', key: 'k', model: 'x' }, 'openai')).toEqual({ provider: 'openai', key: 'k', model: MODELS.openai })
})
