import { MAX_BOXES, MAX_CODE_LINES, cleanName, REVEALS, type Box, type CodeSection } from './codePanel'

export type AiProvider = 'anthropic' | 'openai'
export interface AiConfig { provider: AiProvider; keys: Record<AiProvider, string>; models: Record<AiProvider, string>; parts: boolean }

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

export function defaultAiConfig(): AiConfig { return { provider: 'anthropic', keys: { anthropic: '', openai: '' }, models: { ...DEFAULT_MODELS }, parts: false } }

/** The saved record (raw localStorage text) checked field by field; anything else falls back to the defaults. Also reads the old one-key shape. */
export function loadAiConfig(raw: string | null): AiConfig {
  const d = defaultAiConfig()
  try {
    const o = JSON.parse(raw ?? '')
    const provider = o?.provider === 'anthropic' || o?.provider === 'openai' ? o.provider as AiProvider : null
    if (!provider) return d
    const ok = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_FIELD
    d.provider = provider
    d.parts = o.parts === true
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

/** Percent between the grid lines the UI draws on the frame it sends with PARTS_PROMPT. */
export const GRID_STEP = 10

const codeRules = (position: string) => [
  'You see one frame of a picture that will be shown as ASCII art. Next to it a person types code on screen, so the code has to read like the real creative-coding program that draws THIS picture as ASCII.',
  'Write TypeScript for it. First look at the picture and list its real, distinct things (for a night scene: sky, moon, hills, house, windows and light, trees, snow or ground, stars). Do not write your list or any explanation; the list is only for you. Then return 6 to 10 named sections, in the order a person would build the scene: the background first, then the large shapes back to front, then the main subject, then its parts, then small things and lights last.',
  'Each section has:',
  '- "name": snake_case, the thing it draws.',
  `- "code": 8 to 12 lines of TypeScript: a function named after the thing; numeric constants that plausibly describe it (${position}); the characters or the hex colour it would use (a ramp string, a hex colour that matches the picture); a loop or a distance test that would produce that shape. At most 70 characters a line, two-space indent, a short comment where a person would write one.`,
  'The first section\'s code may start with two or three shared lines (grid size, a ramp, a put(x, y, ch) helper) that later sections call, so the whole thing reads as one program.',
  'All sections together are 70 to 100 lines, never more than 105 counting one blank line between sections. The code never runs; it has to read like real code and match the picture.',
]

export const CODE_PROMPT = [
  ...codeRules('position and size as fractions of the picture, estimated by eye, e.g. const MOON = { x: 0.78, y: 0.16, r: 0.07 }'),
  'Reply with only this JSON and nothing else: {"file": "<short_snake_case>.ts", "sections": [{"name": "...", "code": "..."}]}',
].join('\n')

export const PARTS_PROMPT = [
  ...codeRules('position and size as fractions of the picture'),
  `The picture has a thin grid drawn over it: a line every ${GRID_STEP} % with the percent written along the top and left edges. Use it to read positions exactly. Do not describe the grid in the code.`,
  'Read x and w on the numbers along the top and y and h on the numbers along the left; give whole percents. Each edge of a box touches the outermost pixels of the thing, with no margin. If one box would cover empty space between two instances, use separate boxes (up to 4). A thing smaller than 3 % still gets a box of at least 3 x 3.',
  'Each section also has:',
  '- "boxes": 1 to 4 tight bounding boxes {"x", "y", "w", "h"} in percent of the picture (x and y are the top-left corner), around where that thing REALLY is. Give separate boxes for separate instances: a tree on the left and one on the right are two boxes of one "trees" section. The FIRST section is the background and its box is the whole picture {"x": 0, "y": 0, "w": 100, "h": 100}; every other box must be tight around the thing, never the whole picture.',
  '- "shape": "ellipse" or "rect". Use "ellipse" only when the thing looks round in the picture; its box is the bounding box of that round shape.',
  '- "reveal": how it appears while built. "rise" for things that grow from the ground (trees, buildings, hills), "radial" for round or glowing things (sun, moon, lamps), "sweep" for flat wide things (ground, water, horizon), "scatter" for many small things (stars, snow, lights), "rows" otherwise.',
  'In each section\'s code, the position and size constants are that section\'s first box divided by 100 (for example a box {x: 70, y: 10, w: 14, h: 12} gives const MOON = { x: 0.77, y: 0.16, r: 0.07 } as its centre and half-size), so the code and the box agree.',
  'Reply with only this JSON and nothing else: {"file": "<short_snake_case>.ts", "sections": [{"name": "...", "boxes": [{"x": 0, "y": 0, "w": 100, "h": 100}], "shape": "rect", "reveal": "rows", "code": "..."}]}',
].join('\n')

const DECLINED = 'The provider declined this picture.'

export function buildRequest(cfg: AiRequest, jpegBase64: string, parts = false): { url: string; init: RequestInit } {
  const prompt = parts ? PARTS_PROMPT : CODE_PROMPT
  const common = { method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer' } as const
  if (cfg.provider === 'anthropic') {
    const body = { model: cfg.model, max_tokens: 16000, messages: [{ role: 'user', content: [
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpegBase64 } },
      { type: 'text', text: prompt },
    ] }] }
    return { url: 'https://api.anthropic.com/v1/messages', init: { ...common, headers: { 'x-api-key': cfg.key, 'anthropic-version': '2026-10-21', 'content-type': 'application/json', 'anthropic-dangerous-direct-browser-access': 'true' }, body: JSON.stringify(body) } }
  }
  // No token limit: reasoning models count thinking against it and would cut the reply off
  const body = { model: cfg.model, messages: [{ role: 'user', content: [
    { type: 'text', text: prompt },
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

export interface Generated { file: string; code: string; sections: CodeSection[] }

/** Area in percent of the picture's square (out of 10000) that a box really covers once clamped to the picture. */
const clipped = (b: Box) => Math.max(0, Math.min(100, b.x + b.w) - Math.max(0, b.x)) * Math.max(0, Math.min(100, b.y + b.h) - Math.max(0, b.y))
const isBox = (b: any): b is Box => !!b && ['x', 'y', 'w', 'h'].every((k) => typeof b[k] === 'number' && Number.isFinite(b[k]))

/** Sections come back only when the reply gave them boxes (the code-only reply therefore has none). */
export function parseCode(text: string): Generated | null {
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
      let code = s.code.replace(/\s+$/, '')
      const n = code.split('\n').length
      if (parts.length && line + n > MAX_CODE_LINES) break // whole sections only; the first one is cut to the limit
      if (!parts.length && n > MAX_CODE_LINES) code = code.split('\n').slice(0, MAX_CODE_LINES).join('\n')
      const boxes = (Array.isArray(s.boxes) ? s.boxes : [s]).slice(0, MAX_BOXES).filter(isBox).map(({ x, y, w, h }: Box) => ({ x, y, w, h }))
      // A section that is not the first and whose only box is most of the picture was not localised: it would swallow everything.
      const swallows = parts.length > 0 && boxes.length === 1 && clipped(boxes[0]!) > 7000
      if (boxes.length && !swallows) {
        const shape = s.shape === 'ellipse' ? 'ellipse' : 'rect'
        const name = cleanName(typeof s.name === 'string' ? s.name : '') || `part_${parts.length + 1}`
        sections.push({ name, on: true, line, boxes, shape, reveal: REVEALS.includes(s.reveal) ? s.reveal : shape === 'ellipse' ? 'radial' : 'rows', kind: s.kind === 'colour' ? 'colour' : 'draw' })
      }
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

export async function generateCode(cfg: AiRequest, jpegBase64: string, opts: { parts: boolean }, signal?: AbortSignal): Promise<Generated> {
  const { url, init } = buildRequest(cfg, jpegBase64, opts.parts)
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
