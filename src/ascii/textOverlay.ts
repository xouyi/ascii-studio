// Text lane: captions written into the ASCII grid. Framework-free, pure.

import type { AsciiFrame } from './convert'

/** One text on the grid at a moment, already resolved from its region (see `overlaysAt` in regions.ts). */
export interface TextOverlay {
  /** 1-3 lines. */
  text: string
  /** Centre of the text block, percent of the grid's width / height. */
  x: number
  y: number
  color: string
  /** Characters of `text` shown (newlines count): the typewriter. */
  shown: number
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
