export type AiProvider = 'anthropic' | 'openai'
export interface AiConfig { provider: AiProvider; keys: Record<AiProvider, string>; models: Record<AiProvider, string> }

/** What one request carries: only the selected provider's own key and model. */
export interface AiRequest { provider: AiProvider; key: string; model: string }

// Names confirmed 2026-12-17: Anthropic via the claude-api skill, OpenAI via developers.openai.com/api/docs/models
export const DEFAULT_MODELS: Record<AiProvider, string> = { anthropic: 'claude-opus-5-5', openai: 'gpt-6.3-astra' }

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

export const CODE_PROMPT = 'You see one frame of a picture that will be shown as ASCII art. Write TypeScript that looks like the creative-coding program which draws THIS picture as ASCII: name the file, the functions, the constants and the comments after what is actually in the picture (its subject, shapes, colours, light, motion). 60 to 100 lines, at most 70 characters a line, two-space indent, small functions, some numeric constants, a few short comments. It never has to run; it has to read like real code. Reply with only this JSON and nothing else: {"file": "<short_snake_case>.ts", "code": "<the code>"}'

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

export function parseCode(text: string): { file: string; code: string } | null {
  const a = text.indexOf('{'), b = text.lastIndexOf('}')
  if (a < 0 || b <= a) return null
  try {
    const o = JSON.parse(text.slice(a, b + 1))
    if (typeof o?.file !== 'string' || !o.file.trim() || typeof o.code !== 'string' || !o.code.trim()) return null
    return { file: o.file, code: o.code }
  } catch { return null }
}

export function errorText(status: number): string {
  if (status === 401 || status === 403) return 'The API key was not accepted.'
  if (status === 429) return 'The provider is rate limiting this key. Try again in a moment.'
  if (status === 400 || status === 404) return 'The provider rejected the request. Check the model name.'
  return 'The provider had an error. Try again.'
}

export async function generateCode(cfg: AiRequest, jpegBase64: string, signal?: AbortSignal): Promise<{ file: string; code: string }> {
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
