// Terminal output: one frame as ANSI text (.ans), a timeline as a self-contained shell script (.sh).
// Also the shared "walk the timeline and convert each frame to text" loop used by the animated HTML export.

import { EMPTY_GLYPH, type AsciiFrame } from './convert'
import { ExportAbort, planGif } from './export'
import { convertCurrent, type MarkupInput } from './exportMarkup'
import { cellColors } from './render'
import type { Settings } from './settings'
import type { FrameSource } from './source'

// shortcut: text animations keep at most 300 frames (planGif already stops at 200) and the first 30 s, longer clips are cut; raise if people ask
export const TEXT_MAX_FRAMES = 300
export const TEXT_MAX_SECONDS = 30

export interface AnsiOptions {
  ramp: readonly string[]
  /** `#rrggbb` painted behind every row, or null for the terminal's own background. */
  bg: string | null
  /** `#rrggbb` used for every glyph (mono look), or null to take each cell's colour. */
  mono: string | null
}

const rgbOf = (hex: string) => `${parseInt(hex.slice(1, 3), 16)};${parseInt(hex.slice(3, 5), 16)};${parseInt(hex.slice(5, 7), 16)}`
const isHex = (c: string) => /^#[0-9a-f]{6}$/i.test(c)
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/ // an ESC from the custom character set must never reach the terminal

/** The frame as text with 24-bit colour escapes: a colour is written only when it changes along the row, every row ends with a reset. */
export function frameToAnsi(frame: AsciiFrame, colours: ArrayLike<number>, opts: AnsiOptions): string {
  const mono = opts.mono && isHex(opts.mono) ? `\x1b[38;2;${rgbOf(opts.mono)}m` : null
  const bg = opts.bg && isHex(opts.bg) ? `\x1b[48;2;${rgbOf(opts.bg)}m` : ''
  let out = ''
  for (let y = 0; y < frame.rows; y++) {
    let row = bg
    let last = ''
    for (let x = 0; x < frame.cols; x++) {
      const i = y * frame.cols + x
      const g = frame.glyph[i]!
      let ch = g === EMPTY_GLYPH ? ' ' : (opts.ramp[g] ?? ' ')
      if (ch === '' || CONTROL.test(ch)) ch = ' '
      if (ch !== ' ') {
        const c = mono ?? `\x1b[38;2;${colours[i * 3]};${colours[i * 3 + 1]};${colours[i * 3 + 2]}m`
        if (c !== last) row += c
        last = c
      }
      row += ch
    }
    out += (bg ? row : row.replace(/ +$/, '')) + '\x1b[0m\n'
  }
  return out
}

/** ANSI text of a converted frame, coloured the way the HTML and SVG exports colour it. */
export function ansiOf(input: MarkupInput): string {
  const { frame, render } = input
  return frameToAnsi(frame, cellColors(frame, render), {
    ramp: render.ramp,
    bg: render.transparentBg ? null : render.bgColor,
    mono: render.colorMode === 'mono' && !render.text ? render.monoColor : null,
  })
}

export const exportAnsi = (source: FrameSource, s: Settings) => ansiOf(convertCurrent(source, s))

/** A POSIX shell script that loops the frames in a terminal until Ctrl+C; every frame is a quoted heredoc, so the art is never interpreted. */
export function buildShell(frames: readonly string[], delaysMs: readonly number[], title = 'ASCII art'): string {
  let end = 'ASCII_FRAME_END'
  while (frames.some((f) => f.includes(end))) end += '_X'
  const body = frames.map((f, i) => `printf '\\033[H'\ncat <<'${end}'\n${f}${end}\nsleep ${(Math.max(delaysMs[i] ?? 0, 20) / 1000).toFixed(3)}\n`).join('')
  return `#!/bin/sh\n# ${title.replace(/[\r\n]+/g, ' ')}, press Ctrl+C to stop\ntrap 'printf "\\033[?25h\\033[0m\\n"' EXIT\ntrap 'exit 0' INT TERM\nprintf '\\033[?25l\\033[2J'\nwhile :; do\n${body}done\n`
}

export interface Timeline<T> {
  items: T[]
  delays: number[]
  /** The clip was longer than the limit and ended early. */
  cut: boolean
}

export interface TimelineOptions {
  onProgress?: (p: number) => void
  signal?: AbortSignal
  settingsAt?: (t: number) => Settings
}

/** Seeks to every frame the GIF export would use (up to the limits) and maps its converted text frame through `fn`. */
export async function mapTimeline<T>(source: FrameSource, s: Settings, opts: TimelineOptions, fn: (m: MarkupInput) => T): Promise<Timeline<T>> {
  s = { ...s } // the settings are live while the export runs
  const all = planGif(source, s, 1).frames
  let at = 0
  let n = 0
  while (n < all.length && n < TEXT_MAX_FRAMES && at < TEXT_MAX_SECONDS * 1000) at += all[n++]!.delay
  const plan = all.slice(0, n)
  const wasPlaying = source.playing
  const prevTime = source.time
  source.pause()
  const items: T[] = []
  try {
    for (let i = 0; i < plan.length; i++) {
      if (opts.signal?.aborted) throw new ExportAbort()
      await source.seek(plan[i]!.t)
      items.push(fn(convertCurrent(source, opts.settingsAt ? opts.settingsAt(plan[i]!.t) : s)))
      opts.onProgress?.((i + 1) / plan.length)
      await new Promise((r) => setTimeout(r))
    }
  } finally {
    await source.seek(prevTime)
    if (wasPlaying) source.play()
  }
  return { items, delays: plan.map((f) => f.delay), cut: n < all.length }
}
