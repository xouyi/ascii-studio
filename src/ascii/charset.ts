// Glyph ramps sorted by measured ink density for a given font.

import { CHARSETS, type Settings, getFont } from './settings'

const cache = new Map<string, string[]>()
let probe: HTMLCanvasElement | null = null

/** Sum of alpha of one glyph rendered on a tiny canvas. */
function measureInk(ctx: CanvasRenderingContext2D, ch: string, font: string): number {
  const size = ctx.canvas.width
  ctx.clearRect(0, 0, size, size)
  ctx.font = font
  ctx.fillStyle = '#fff'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  ctx.fillText(ch, size / 2, size / 2)
  const d = ctx.getImageData(0, 0, size, size).data
  let sum = 0
  for (let i = 3; i < d.length; i += 4) sum += d[i]!
  return sum
}

/** Split into unique code points, keep order of first appearance. */
function uniqueChars(text: string): string[] {
  return [...new Set(Array.from(text))]
}

/**
 * Returns the ramp from least ink to most ink for the font.
 * Space always has zero ink and therefore sorts first.
 */
export function buildRamp(chars: string, family: string, bold: boolean): string[] {
  const key = `${family}|${bold}|${chars}`
  const hit = cache.get(key)
  if (hit) return hit
  const list = uniqueChars(chars)
  // Every ramp needs an empty glyph for the darkest cells; with a single character and no space
  // the brightest cells would otherwise point past the end of the ramp.
  if (!list.includes(' ')) list.unshift(' ')
  if (!probe) {
    probe = document.createElement('canvas')
    probe.width = probe.height = 48
  }
  const ctx = probe.getContext('2d', { willReadFrequently: true })!
  const font = `${bold ? 700 : 400} 36px ${family}`
  const scored = list.map((ch) => ({ ch, ink: ch === ' ' ? 0 : measureInk(ctx, ch, font) }))
  scored.sort((a, b) => a.ink - b.ink)
  const ramp = scored.map((s) => s.ch)
  if (cache.size > 64) cache.clear()
  cache.set(key, ramp)
  return ramp
}

export function rampForSettings(s: Settings): string[] {
  const chars = s.charset === 'custom' ? s.customChars : (CHARSETS.find((c) => c.id === s.charset)?.chars ?? ' .:-=+*#%@')
  return buildRamp(chars, getFont(s.fontId).family, s.bold)
}
