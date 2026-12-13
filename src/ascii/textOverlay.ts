// Text lane: what a text looks like at a moment, and the captions written into the ASCII grid. Framework-free, pure.

import type { AsciiFrame } from './convert'
import type { TextAnim, TextFields } from './textStyle'

/** One text at a moment, already resolved from its region (see `overlaysAt` in regions.ts). `mode` says where it is drawn. */
export interface TextOverlay extends TextFields {
  /** Characters of `text` shown (newlines count): the typewriter. */
  shown: number
  /** 0..1 fade of the whole text (overlay mode). */
  alpha: number
  /** 0..1: how far the text still has to rise into place (or has sunk away), in lines (overlay mode). */
  rise: number
}

export interface AnimState {
  alpha: number
  shown: number
  rise: number
}

/** What an in or out animation looks like at progress `p` (0 = hidden, 1 = fully there) for a text of `chars` characters. */
export function animState(kind: TextAnim, p: number, chars: number): AnimState {
  const q = !(p > 0) ? 0 : p > 1 ? 1 : p
  if (kind === 'fade') return { alpha: q, shown: chars, rise: 0 }
  if (kind === 'typewriter') return { alpha: 1, shown: Math.ceil(q * chars), rise: 0 }
  if (kind === 'slide') return { alpha: q, shown: chars, rise: 1 - q }
  return { alpha: 1, shown: chars, rise: 0 }
}

/** The in and the out animation together: only one of them is ever away from "fully there" (they cannot overlap, fades fit the region). */
export function combineAnim(a: AnimState, b: AnimState): AnimState {
  return { alpha: a.alpha * b.alpha, shown: Math.min(a.shown, b.shown), rise: a.rise + b.rise }
}

const isBlank = (c: string) => /\s/.test(c)

/** Every distinct drawn character of the texts, in order; their glyph index in the ramp is `base + position`. */
export function textChars(texts: readonly TextOverlay[]): string[] {
  return [...new Set(texts.flatMap((t) => [...t.text].filter((c) => !isBlank(c))))]
}

/** Replaces the glyphs of the cells the texts land on, one character per cell (blanks leave the cell alone), clipped at the edges. */
export function stampTexts(frame: Pick<AsciiFrame, 'cols' | 'rows' | 'glyph'>, texts: readonly TextOverlay[], base: number): void {
  const { cols, rows } = frame
  const chars = textChars(texts)
  for (const t of texts) {
    const lines = t.text.split('\n')
    const top = Math.round((t.y / 100) * rows - lines.length / 2)
    let seen = 0
    lines.forEach((line, li) => {
      const cs = [...line]
      const left = Math.round((t.x / 100) * cols - cs.length / 2)
      const row = top + li
      cs.forEach((c, ci) => {
        const col = left + ci
        if (seen + ci < t.shown && !isBlank(c) && col >= 0 && col < cols && row >= 0 && row < rows) frame.glyph[row * cols + col] = base + chars.indexOf(c)
      })
      seen += cs.length + 1
    })
  }
}
