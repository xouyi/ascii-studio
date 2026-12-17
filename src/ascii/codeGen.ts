import { MAX_BOXES, REVEALS, type Box, type CodeSection } from './codePanel'

export type AiProvider = 'anthropic' | 'openai'
export interface AiConfig { provider: AiProvider; keys: Record<AiProvider, string>; models: Record<AiProvider, string> }

/** What one request carries: only the selected provider's own key and model. */
export interface AiRequest { provider: AiProvider; key: string; model: string }

// Names confirmed 2026-12-17: Anthropic via the claude-api skill, OpenAI via developers.openai.com/api/docs/models
export const DEFAULT_MODELS: Record<AiProvider, string> = { anthropic: 'claude-opus-5-5', openai: 'gpt-6.3-astra' }
/** The models offered in the select, the default first. Names go stale, so the UI also lets a name be typed. */
export const MODEL_OPTIONS: Record<AiProvider, { value: string; label: string }[]> = {
  anthropic: [
    { value: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
    { value: 'claude-fable-5-2', label: 'Claude Fable 5.2 (most capable)' },
    { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (faster)' },
    { value: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (fastest, cheapest)' },
  ],
  openai: [
    { value: 'gpt-6.3-astra', label: 'GPT-6.3 Astra' },
    { value: 'gpt-6.2-sol', label: 'GPT-6.2 Sol (everyday)' },
    { value: 'gpt-6.1-terra', label: 'GPT-6.1 Terra (fast, visual)' },
    { value: 'gpt-6-luna', label: 'GPT-6 Luna (most efficient)' },
  ],
}

export const AI_STORAGE_KEY = 'ascii-studio:ai'
const MAX_FIELD = 300

export function defaultAiConfig(): AiConfig { return { provider: 'anthropic', keys: { anthropic: '', openai: '' }, models: { ...DEFAULT_MODELS } } }

/** The saved record (raw localStorage text) checked field by field; anything else falls back to the defaults. Also reads the old one-key shape. */
export function loadAiConfig(raw: string | null): AiConfig {
  const d = defaultAiConfig()
  try {
    const o = JSON.parse(raw ?? '')
    const provider = o?.provider === 'anthropic' || o?.provider === 'openai' ? o.provider as AiProvider : null
    if (!provider) return d
    const ok = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_FIELD
    d.provider = provider
    const old = o.keys === undefined && o.models === undefined // { provider, key, model }
    for (const p of ['anthropic', 'openai'] as const) {
      const k = old ? (p === provider ? o.key : '') : o.keys?.[p]
      const m = old ? (p === provider ? o.model : '') : o.models?.[p]
      d.keys[p] = ok(k) ? k : ''
      d.models[p] = ok(m) && m ? m : DEFAULT_MODELS[p]
    }
    return d
  } catch { return defaultAiConfig() }
}

export const CODE_PROMPT = [
  'You see one frame of a picture that will be shown as ASCII art and "programmed" on screen: the picture is built object by object while a person types code, and each part of the code makes its own part of the picture appear.',
  'Write TypeScript that reads like the creative-coding program that really draws THIS picture as ASCII.',
  'First look at the picture and list its real, distinct things (for a night scene: sky, moon, hills, house, windows and light, trees, snow or ground, stars). Then return 7 to 12 sections, in the order a person would build the scene:',
  '1. The background or sky first: one section whose box is the whole picture (0 0 100 100). Everything else is drawn on top of it, and the most specific (smallest) box owns a cell, so the background fills in around the other things.',
  '2. Then the large shapes, back to front (far hills before near ground).',
  '3. Then the main subject, then its parts (roof, door, windows).',
  '4. Then small things and lights last (stars, snow, glows).',
  'Each section has:',
  '- "name": snake_case, the thing it draws.',
  '- "boxes": 1 to 4 tight bounding boxes {"x", "y", "w", "h"} in percent of the picture (x and y are the top-left corner), around where that thing REALLY is. Tight, not generous. Give separate boxes for separate instances: a tree on the left and one on the right are two boxes of one "trees" section.',
  '- "shape": "ellipse" for round things, otherwise "rect".',
  '- "reveal": how it should appear. "rise" for things that grow from the ground (trees, buildings, hills, mountains), "radial" for round or glowing things (sun, moon, lamps, faces), "sweep" for flat wide things (ground, water, horizon), "scatter" for many small things (stars, snow, lights, texture), "rows" otherwise (top to bottom).',
  '- "kind": "draw" (almost always), or "colour" only for a separate palette or lighting pass over an area.',
  '- "code": 6 to 14 lines of TypeScript that read like the real code that draws THAT thing in ASCII: a function named after the thing; numeric constants taken from the picture and consistent with its box (its centre and size as fractions of the picture, e.g. const MOON = { x: 0.78, y: 0.16, r: 0.07 }); the characters or colour it would use (a ramp string, a hex colour that matches what is in the picture); a loop or a distance test that would plausibly produce that shape. At most 70 characters a line, two-space indent, a short comment where a person would write one.',
  'The first section\'s code may start with two or three shared lines (grid size, a ramp, a put(x, y, ch) helper) that later sections call, so the whole thing reads as one program.',
  'All sections together are 70 to 100 lines. The code never runs; it has to read like real code and match the picture.',
  'Reply with only this JSON and nothing else: {"file": "<short_snake_case>.ts", "sections": [{"name": "...", "boxes": [{"x": 0, "y": 0, "w": 100, "h": 100}], "shape": "rect", "reveal": "rows", "kind": "draw", "code": "..."}]}',
].join('\n')

const DECLINED = 'The provider declined this picture.'

export function buildRequest(cfg: AiRequest, jpegBase64: string): { url: string; init: RequestInit } {
  const common = { method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer' } as const
  if (cfg.provider === 'anthropic') {
    const body = { model: cfg.model, max_tokens: 16000, messages: [{ role: 'user', content: [
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpegBase64 } },
      { type: 'text', text: CODE_PROMPT },
    ] }] }
    return { url: 'https://api.anthropic.com/v1/messages', init: { ...common, headers: { 'x-api-key': cfg.key, 'anthropic-version': '2026-10-21', 'content-type': 'application/json', 'anthropic-dangerous-direct-browser-access': 'true' }, body: JSON.stringify(body) } }
  }
  // No token limit: reasoning models count thinking against it and would cut the reply off
  const body = { model: cfg.model, messages: [{ role: 'user', content: [
    { type: 'text', text: CODE_PROMPT },
    { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${jpegBase64}` } },
  ] }] }
  return { url: 'https://api.openai.com/v1/chat/completions', init: { ...common, headers: { Authorization: `Bearer ${cfg.key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) } }
}

export function readReply(provider: AiProvider, json: unknown): string {
  const j = json as any
  if (provider === 'anthropic') {
    const blocks = j?.content
    return Array.isArray(blocks) ? blocks.filter((b: any) => b?.type === 'text' && typeof b.text === 'string').map((b: any) => b.text).join('') : ''
  }
  const c = j?.choices?.[0]?.message?.content
  return typeof c === 'string' ? c : ''
}

/** True when the provider declined to describe the picture (Anthropic stop_reason, OpenAI message.refusal). */
export function wasRefused(provider: AiProvider, json: unknown): boolean {
  const j = json as any
  if (provider === 'anthropic') return j?.stop_reason === 'refusal'
  const r = j?.choices?.[0]?.message?.refusal
  return typeof r === 'string' && r.length > 0
}

export interface GeneratedCode { file: string; code: string; sections: CodeSection[] }

const isBox = (b: any): b is Box => !!b && ['x', 'y', 'w', 'h'].every((k) => typeof b[k] === 'number' && Number.isFinite(b[k]))

export function parseCode(text: string): GeneratedCode | null {
  const a = text.indexOf('{'), b = text.lastIndexOf('}')
  if (a < 0 || b <= a) return null
  try {
    const o = JSON.parse(text.slice(a, b + 1))
    if (typeof o?.file !== 'string' || !o.file.trim()) return null
    if (!Array.isArray(o.sections)) return typeof o.code === 'string' && o.code.trim() ? { file: o.file, code: o.code, sections: [] } : null
    const parts: string[] = []
    const sections: CodeSection[] = []
    let line = 0
    for (const s of o.sections) {
      if (typeof s?.code !== 'string' || !s.code.trim()) continue
      const code = s.code.replace(/\s+$/, '')
      const boxes = (Array.isArray(s.boxes) ? s.boxes : [s]).slice(0, MAX_BOXES).filter(isBox).map(({ x, y, w, h }: Box) => ({ x, y, w, h }))
      if (!boxes.length) boxes.push({ x: 0, y: 0, w: 100, h: 100 })
      const shape = s.shape === 'ellipse' ? 'ellipse' : 'rect'
      sections.push({ line, boxes, shape, reveal: REVEALS.includes(s.reveal) ? s.reveal : shape === 'ellipse' ? 'radial' : 'rows', kind: s.kind === 'colour' ? 'colour' : 'draw' })
      parts.push(code)
      line += code.split('\n').length + 1
    }
    return parts.length ? { file: o.file, code: parts.join('\n\n'), sections } : null
  } catch { return null }
}

export function errorText(status: number): string {
  if (status === 401 || status === 403) return 'The API key was not accepted.'
  if (status === 429) return 'The provider is rate limiting this key. Try again in a moment.'
  if (status === 400 || status === 404) return 'The provider rejected the request. Check the model name.'
  return 'The provider had an error. Try again.'
}

export async function generateCode(cfg: AiRequest, jpegBase64: string, signal?: AbortSignal): Promise<GeneratedCode> {
  const { url, init } = buildRequest(cfg, jpegBase64)
  let res: Response
  try { res = await fetch(url, { ...init, signal }) } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e
    throw new Error('The provider could not be reached.')
  }
  if (!res.ok) throw new Error(errorText(res.status))
  let json: unknown
  try { json = await res.json() } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e
    throw new Error('The reply could not be read. Try again.')
  }
  if (wasRefused(cfg.provider, json)) throw new Error(DECLINED)
  const out = parseCode(readReply(cfg.provider, json))
  if (!out) throw new Error('The reply could not be read. Try again.')
  return out
}
