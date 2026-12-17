/** The code panel's pure model: what is typed when, which lines show, and the colouring. */
import { DEFAULT_THEME, isTheme } from './codeThemes'

/** Saved with the project. */
/** `typing`: seconds the whole code takes to type; 0 = it finishes with the video (at TYPING_END of its length). A longer time than the video leaves the code unfinished at the end; the picture's build always follows the video, so the picture is complete either way. */
export interface CodeSpec { on: boolean; file: string; code: string; height: number; hud: boolean; theme: string; buildMode: BuildMode; typing: number; sections: CodeSection[]; ai: AiResult | null }
/** How the picture is built while the code is typed: not at all, continuously with the code, or part by part (needs sections). */
export type BuildMode = 'off' | 'flow' | 'parts'
const BUILD_MODES: readonly BuildMode[] = ['off', 'flow', 'parts']
/** The last AI output, kept with the project so it never has to be requested again. */
export interface AiResult { file: string; code: string; sections: CodeSection[]; model: string; at: number }
/** A box in percent of the picture (x, y = top-left corner). */
export interface Box { x: number; y: number; w: number; h: number }
/** How a part appears: rows top to bottom, rise bottom to top, sweep left to right, radial from the centre, scatter in random order. */
export type Reveal = 'rows' | 'rise' | 'sweep' | 'radial' | 'scatter'
export const REVEALS: readonly Reveal[] = ['rows', 'rise', 'sweep', 'radial', 'scatter']
/** Which part of the picture a stretch of the code draws: from line `line` to the next section's line; one thing may sit in up to MAX_BOXES places. */
export interface CodeSection { name: string; line: number; boxes: Box[]; shape: 'rect' | 'ellipse'; reveal: Reveal; kind: 'draw' | 'colour'; on: boolean }
export interface BuildStep { boxes: Box[]; shape: 'rect' | 'ellipse'; reveal: Reveal; kind: 'draw' | 'colour'; p: number }
/** How far the picture is built: overall typing progress and, per section, how much of its characters are typed (both 0..1). */
export interface BuildState { p: number; mode: 'flow' | 'parts'; steps: BuildStep[] }
/** The panel at one moment; lives on Settings.code for one frame, like Settings.texts. */
export interface CodeFrame { file: string; lines: string[]; shown: number; height: number; hud: boolean; time: number; theme: string; build?: BuildState }
export type TokenKind = 'plain' | 'keyword' | 'number' | 'string' | 'comment' | 'call'
export interface Token { text: string; kind: TokenKind }

export const MAX_CODE_LINES = 120
export const MAX_CODE_COLS = 100
export const TYPING_END = 0.92
/** Longest typing time that can be set by hand, seconds. */
export const MAX_TYPING = 600
export const MAX_SECTIONS = 12
export const MAX_BOXES = 4

export function defaultCode(): CodeSpec {
  return { on: false, file: 'sketch.ts', code: '', height: 35, hud: true, theme: DEFAULT_THEME, buildMode: 'flow', typing: 0, sections: [], ai: null }
}

export function sanitizeCode(raw: unknown): CodeSpec | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const file = cleanFile(r.file)
  const code = cleanCode(r.code)
  const h = typeof r.height === 'number' && Number.isFinite(r.height) ? r.height : 35
  // Records from before the build styles: a boolean build (false = off); anything else, with or without sections, is the continuous flow.
  const buildMode: BuildMode = BUILD_MODES.includes(r.buildMode as BuildMode) ? r.buildMode as BuildMode : r.buildMode === undefined && r.build === false ? 'off' : 'flow'
  return { on: !!r.on, file: file || 'sketch.ts', code, height: Math.min(50, Math.max(20, h)), hud: r.hud !== false, theme: isTheme(r.theme) ? r.theme : DEFAULT_THEME, buildMode, typing: typeof r.typing === 'number' && Number.isFinite(r.typing) ? Math.min(MAX_TYPING, Math.max(0, r.typing)) : 0, sections: sanitizeSections(r.sections, code.split('\n').length), ai: sanitizeAi(r.ai) }
}

const cleanFile = (v: unknown) => (typeof v === 'string' ? v : '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40)
const cleanCode = (v: unknown) => (typeof v === 'string' ? v : '').replace(/\r/g, '').replace(/\t/g, '  ').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').split('\n').slice(0, MAX_CODE_LINES).map((l) => l.slice(0, MAX_CODE_COLS)).join('\n')

function sanitizeAi(raw: unknown): AiResult | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.code !== 'string') return null
  const code = cleanCode(r.code)
  if (!code.trim()) return null
  return { file: cleanFile(r.file) || 'sketch.ts', code, sections: sanitizeSections(r.sections, code.split('\n').length), model: typeof r.model === 'string' ? r.model.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 80) : '', at: typeof r.at === 'number' && Number.isFinite(r.at) ? r.at : 0 }
}

const sectionsKey = (l: CodeSection[]) => JSON.stringify(l.map((s) => [s.name, s.line, s.boxes.map((b) => [b.x, b.y, b.w, b.h]), s.shape, s.reveal, s.kind, s.on]))
/** The code and the parts on screen are exactly what the AI wrote (not edited since). */
export const isAiCode = (spec: CodeSpec): boolean => spec.ai !== null && spec.code === spec.ai.code && sectionsKey(spec.sections ?? []) === sectionsKey(spec.ai.sections)
/** At least one section that is on and has a box. */
export const hasParts = (spec: CodeSpec): boolean => (spec.sections ?? []).some((s) => s.on && s.boxes.length > 0)

/** What the main button of the source row does: write code, ask again for it, or take the kept AI code back. */
export const primaryAction = (spec: CodeSpec): 'generate' | 'regenerate' | 'use-ai' => (spec.ai === null ? 'generate' : isAiCode(spec) ? 'regenerate' : 'use-ai')

/** A part's name as the model's answer is cleaned: no control characters, trimmed, at most 24 characters. */
export const cleanName = (s: string): string => s.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 24)

export type Corner = 'nw' | 'ne' | 'sw' | 'se'
export const MIN_BOX = 2
const clampN = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
/** Moves a box by dx, dy percent, keeping it inside the picture. */
export const moveBox = (b: Box, dx: number, dy: number): Box => ({ ...b, x: clampN(b.x + dx, 0, 100 - b.w), y: clampN(b.y + dy, 0, 100 - b.h) })
/** Drags one corner by dx, dy percent; the opposite corner stays, the box stays inside the picture and at least MIN_BOX wide and high. */
export function resizeBox(b: Box, corner: Corner, dx: number, dy: number): Box {
  let x0 = b.x, y0 = b.y, x1 = b.x + b.w, y1 = b.y + b.h
  if (corner.includes('w')) x0 = clampN(x0 + dx, 0, x1 - MIN_BOX)
  else x1 = clampN(x1 + dx, x0 + MIN_BOX, 100)
  if (corner.includes('n')) y0 = clampN(y0 + dy, 0, y1 - MIN_BOX)
  else y1 = clampN(y1 + dy, y0 + MIN_BOX, 100)
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}
/** A new 20 x 20 % box in the middle of the picture, or the same list when the part has MAX_BOXES already. */
export const addBox = (boxes: Box[]): Box[] => (boxes.length >= MAX_BOXES ? boxes : [...boxes, { x: 40, y: 40, w: 20, h: 20 }])
/** Without box i; the last box is never removed. */
export const removeBox = (boxes: Box[], i: number): Box[] => (boxes.length <= 1 ? boxes : boxes.filter((_, k) => k !== i))
/** A fresh sections list with section i changed (never edits the list it is given). */
export const patchSection = (sections: CodeSection[], i: number, patch: Partial<CodeSection>): CodeSection[] => sections.map((s, k) => (k === i ? { ...s, ...patch } : s))

function sanitizeBox(v: unknown): Box | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (!(['x', 'y', 'w', 'h'] as const).every((k) => typeof o[k] === 'number' && Number.isFinite(o[k]))) return null
  const c = (n: unknown, lo: number, hi: number) => Math.min(hi, Math.max(lo, n as number))
  const x = c(o.x, 0, 100), y = c(o.y, 0, 100)
  return { x, y, w: Math.min(100 - x, c(o.w, 1, 100)), h: Math.min(100 - y, c(o.h, 1, 100)) }
}

function sanitizeSections(raw: unknown, lines: number): CodeSection[] {
  if (!Array.isArray(raw)) return []
  const out: CodeSection[] = []
  for (const s of raw.slice(0, MAX_SECTIONS)) {
    if (!s || typeof s !== 'object') continue
    // Old saved sections carry one box as x, y, w, h on the section itself.
    const list: unknown[] = Array.isArray(s.boxes) ? s.boxes : [s]
    const boxes = list.slice(0, MAX_BOXES).map(sanitizeBox).filter((b): b is Box => !!b)
    if (!boxes.length) boxes.push({ x: 0, y: 0, w: 100, h: 100 })
    const shape = s.shape === 'ellipse' ? 'ellipse' : 'rect'
    const line = typeof s.line === 'number' && Number.isFinite(s.line) ? Math.min(lines - 1, Math.max(0, s.line)) : 0
    const name = cleanName(typeof s.name === 'string' ? s.name : '') || `part_${out.length + 1}`
    out.push({ name, on: s.on !== false, line: Math.round(line), boxes, shape, reveal: REVEALS.includes(s.reveal) ? s.reveal : shape === 'ellipse' ? 'radial' : 'rows', kind: s.kind === 'colour' ? 'colour' : 'draw' })
  }
  out.sort((a, b) => a.line - b.line)
  return out.filter((s, i) => i === 0 || s.line !== out[i - 1]!.line)
}

export function codeAt(spec: CodeSpec | null | undefined, t: number, end: number): CodeFrame | null {
  if (!spec || !spec.on) return null
  const lines = spec.code.split('\n')
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  if (!lines.some((l) => l.trim())) lines.length = 0
  const total = lines.join('\n').length
  const time = Number.isFinite(t) ? Math.max(0, t) : 0
  const span = spec.typing > 0 ? spec.typing : end * TYPING_END
  const p = span > 0 ? Math.min(1, time / span) : 1
  const shown = Math.round(p * total)
  const frame: CodeFrame = { file: spec.file, lines, shown, height: spec.height, hud: spec.hud, time, theme: isTheme(spec.theme) ? spec.theme : DEFAULT_THEME }
  const mode: BuildMode = spec.buildMode === 'parts' && !hasParts(spec) ? 'flow' : spec.buildMode
  if (mode !== 'off' && lines.length) {
    const at = (line: number) => { let o = 0; for (let i = 0; i < Math.min(line, lines.length); i++) o += lines[i]!.length + 1; return Math.min(o, total) }
    const secs = mode === 'parts' ? (spec.sections ?? []).filter((x) => x.on) : []
    // The build runs on the video's own clock, as if the code were typed in step with it: a slower or faster typing time does not hold the picture back.
    const bp = end > 0 ? Math.min(1, time / (end * TYPING_END)) : 1
    const typed = Math.round(bp * total)
    frame.build = { p: bp, mode: mode === 'parts' ? 'parts' : 'flow', steps: secs.map((s, i) => {
      // Lines before the first section (imports, constants) count toward it.
      const a = i === 0 ? 0 : at(s.line), b = i + 1 < secs.length ? at(secs[i + 1]!.line) : total
      // Plain copies: the spec is reactive in the app, and a proxy cannot be posted to the render workers.
      return { boxes: s.boxes.map((k) => ({ x: k.x, y: k.y, w: k.w, h: k.h })), shape: s.shape, reveal: s.reveal, kind: s.kind, p: Math.min(1, Math.max(0, (typed - a) / Math.max(1, b - a))) }
    }) }
  }
  return frame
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
