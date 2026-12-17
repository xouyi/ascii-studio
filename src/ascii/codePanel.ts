/** The code panel's pure model: what is typed when, which lines show, and the colouring. */

/** Saved with the project. */
export interface CodeSpec { on: boolean; file: string; code: string; height: number; hud: boolean }
/** The panel at one moment; lives on Settings.code for one frame, like Settings.texts. */
export interface CodeFrame { file: string; lines: string[]; shown: number; height: number; hud: boolean; time: number }
export type TokenKind = 'plain' | 'keyword' | 'number' | 'string' | 'comment' | 'call'
export interface Token { text: string; kind: TokenKind }

export const MAX_CODE_LINES = 120
export const MAX_CODE_COLS = 100
export const TYPING_END = 0.92

export function defaultCode(): CodeSpec {
  return { on: false, file: 'sketch.ts', code: '', height: 35, hud: true }
}

export function sanitizeCode(raw: unknown): CodeSpec | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const file = (typeof r.file === 'string' ? r.file : '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40)
  const code = (typeof r.code === 'string' ? r.code : '').replace(/\r/g, '').replace(/\t/g, '  ').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').split('\n').slice(0, MAX_CODE_LINES).map((l) => l.slice(0, MAX_CODE_COLS)).join('\n')
  const h = typeof r.height === 'number' && Number.isFinite(r.height) ? r.height : 35
  return { on: !!r.on, file: file || 'sketch.ts', code, height: Math.min(50, Math.max(20, h)), hud: r.hud !== false }
}

export function codeAt(spec: CodeSpec | null | undefined, t: number, end: number): CodeFrame | null {
  if (!spec || !spec.on) return null
  const lines = spec.code.split('\n')
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  if (!lines.some((l) => l.trim())) lines.length = 0
  const total = lines.join('\n').length
  const time = Number.isFinite(t) ? Math.max(0, t) : 0
  const p = end > 0 ? Math.min(1, time / (end * TYPING_END)) : 1
  return { file: spec.file, lines, shown: Math.round(p * total), height: spec.height, hud: spec.hud, time }
}

export function visibleLines(lines: readonly string[], shown: number, rows: number): { first: number; lines: string[]; cursor: number } {
  if (!lines.length || rows < 1) return { first: 0, lines: [], cursor: 0 }
  let idx = 0
  let start = 0
  while (idx < lines.length - 1 && shown > start + lines[idx].length) start += lines[idx++].length + 1
  const first = Math.max(0, idx + 1 - rows)
  const out = lines.slice(first, idx + 1)
  out[out.length - 1] = lines[idx].slice(0, Math.max(0, shown - start))
  return { first, lines: out, cursor: idx - first }
}

const KEYWORDS = new Set('const let var function return for while if else import export from class new type interface of in true false null undefined'.split(' '))
const TOKEN_RE = /(\/\/.*)|('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`)|(\d+(?:\.\d+)?)|([A-Za-z_$][\w$]*)/g

export function tokenize(line: string): Token[] {
  const out: Token[] = []
  const push = (text: string, kind: TokenKind) => {
    if (!text) return
    const last = out[out.length - 1]
    if (kind === 'plain' && last?.kind === 'plain') last.text += text
    else out.push({ text, kind })
  }
  let at = 0
  for (const m of line.matchAll(TOKEN_RE)) {
    push(line.slice(at, m.index), 'plain')
    at = m.index + m[0].length
    if (m[1]) push(m[0], 'comment')
    else if (m[2]) push(m[0], 'string')
    else if (m[3]) push(m[0], 'number')
    else push(m[0], KEYWORDS.has(m[0]) ? 'keyword' : /^\s*\(/.test(line.slice(at)) ? 'call' : 'plain')
  }
  push(line.slice(at), 'plain')
  return out
}
