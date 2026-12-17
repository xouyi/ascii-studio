import { expect, test } from 'bun:test'
import type { AsciiFrame } from './convert'
import { buildShell, frameToAnsi } from './exportAnsi'

const frame = (glyph: number[], cols: number): AsciiFrame => ({ cols, rows: glyph.length / cols, glyph: Uint16Array.from(glyph), rgb: new Uint8ClampedArray(0), lum: new Uint8Array(0) })
const ramp = [' ', 'a', 'b']
const FG = /\x1b\[38;2;[\d;]+m/g

test('a colour escape is written only when the colour changes along the row', () => {
  const f = frame([1, 1, 2, 1], 4)
  const out = frameToAnsi(f, [1, 2, 3, 1, 2, 3, 9, 9, 9, 1, 2, 3], { ramp, bg: null, mono: null })
  expect(out.match(FG)?.length).toBe(3)
  expect(out.startsWith('\x1b[38;2;1;2;3maa')).toBe(true)
})

test('rows end with a reset and a newline, the background comes once per row', () => {
  const f = frame([1, 2, 2, 1], 2)
  const out = frameToAnsi(f, new Array(12).fill(5), { ramp, bg: '#102030', mono: null })
  expect(out).toBe('\x1b[48;2;16;32;48m\x1b[38;2;5;5;5mab\x1b[0m\n\x1b[48;2;16;32;48m\x1b[38;2;5;5;5mba\x1b[0m\n')
})

test('a mono look uses its one colour for every glyph', () => {
  const f = frame([1, 2, 0, 1, 2, 1], 3)
  const out = frameToAnsi(f, [], { ramp, bg: null, mono: '#ff0000' })
  expect(out.match(FG)).toEqual(['\x1b[38;2;255;0;0m', '\x1b[38;2;255;0;0m'])
  expect(out.split('\n').length).toBe(3)
})

test('control characters in the ramp never reach the terminal', () => {
  const out = frameToAnsi(frame([1], 1), [1, 1, 1], { ramp: [' ', '\x1b'], bg: null, mono: null })
  expect(out).toBe('\x1b[0m\n')
})

const frames = ['\x1b[38;2;1;2;3m$HOME `x` \\n \\\\ \'q\' %s\x1b[0m\n', 'plain\n']

test('the script holds one heredoc per frame, a safe delimiter, the trap and the loop', () => {
  const sh = buildShell(frames, [80, 120])
  expect(sh).toContain("trap '")
  expect(sh).toContain('while :; do')
  expect(sh.match(/<<'/g)?.length).toBe(2)
  expect(sh).toContain('sleep 0.080')
  const end = /<<'(\w+)'/.exec(sh)![1]!
  expect(frames.some((f) => f.includes(end))).toBe(false)
})

test('the delimiter avoids anything in the art', () => {
  const sh = buildShell(['ASCII_FRAME_END\n'], [50])
  expect(/<<'(\w+)'/.exec(sh)![1]).toBe('ASCII_FRAME_END_X')
})

test('art with $, backticks, backslashes and quotes survives byte for byte', () => {
  const sh = buildShell(frames, [80, 120])
  const end = /<<'(\w+)'/.exec(sh)![1]!
  const back = [...sh.matchAll(new RegExp(`<<'${end}'\\n([\\s\\S]*?)${end}\\n`, 'g'))].map((m) => m[1])
  expect(back).toEqual(frames)
})
