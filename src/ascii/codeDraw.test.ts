import { expect, test } from 'bun:test'
import { drawCodePanel } from './codeDraw'
import type { CodeFrame } from './codePanel'
import type { Ctx } from './textDraw'

function fake() {
  const rects: number[][] = []
  const texts: { s: string; x: number; y: number }[] = []
  const ctx = {
    save() {}, restore() {}, beginPath() {}, clip() {}, rect() {},
    fillRect: (...a: number[]) => void rects.push(a),
    fillText: (s: string, x: number, y: number) => void texts.push({ s, x, y }),
    measureText: (s: string) => ({ width: s.length * 6 }),
  } as unknown as Ctx
  return { ctx, rects, texts }
}
const frame = (o: Partial<CodeFrame> = {}): CodeFrame => ({ file: 'a.ts', lines: ['const a = 1', 'return a'], shown: 19, height: 35, hud: false, time: 1, theme: 'midnight', ...o })
const W = 400
const H = 800

test('panel starts at H * (1 - height / 100)', () => {
  const { ctx, rects } = fake()
  drawCodePanel(ctx, W, H, frame(), 'mono', 10)
  expect(rects[0]).toEqual([0, H * 0.65, W, H * 0.35])
})

test('no lines: header only, no throw', () => {
  const { ctx, texts } = fake()
  drawCodePanel(ctx, W, H, frame({ lines: [], shown: 0 }), 'mono', 0)
  expect(texts.map((t) => t.s)).toEqual(['a.ts', 'running · 30 fps'])
})

test('line numbers start at first + 1 when scrolled', () => {
  const { ctx, texts } = fake()
  const lines = Array.from({ length: 60 }, (_, i) => `x${i}`)
  drawCodePanel(ctx, W, H, frame({ lines, shown: lines.join('\n').length }), 'mono', 0)
  const nums = texts.filter((t) => /^\d+$/.test(t.s)).map((t) => Number(t.s))
  expect(nums[0]).toBeGreaterThan(1)
  expect(nums[nums.length - 1]).toBe(60)
  expect(nums[1]).toBe(nums[0]! + 1)
})

test('hud off draws nothing above the panel; hud on covers the picture', () => {
  const off = fake()
  const b = drawCodePanel(off.ctx, W, H, frame(), 'mono', 5)
  expect(b).toEqual({ x: 0, y: Math.floor(H * 0.65), w: W, h: H - Math.floor(H * 0.65) })
  expect(off.texts.every((t) => t.y >= H * 0.65)).toBe(true)
  const on = fake()
  expect(drawCodePanel(on.ctx, W, H, frame({ hud: true }), 'mono', 3803)).toEqual({ x: 0, y: 0, w: W, h: H })
  expect(on.texts.some((t) => t.s === 'letters 3 803')).toBe(true)
})

test('a theme changes the panel fill and a keyword colour', () => {
  const run = (theme: string) => {
    const fills: string[] = []
    const colours: Record<string, string> = {}
    let cur = ''
    const ctx = { save() {}, restore() {}, beginPath() {}, clip() {}, rect() {}, measureText: (s: string) => ({ width: s.length * 6 }), fillRect() { fills.push(cur) }, fillText(s: string) { colours[s] = cur }, set fillStyle(v: string) { cur = v }, get fillStyle() { return cur } } as unknown as Ctx
    drawCodePanel(ctx, W, H, frame({ theme }), 'mono', 0)
    return { panel: fills[0], keyword: colours.const }
  }
  const a = run('midnight'), b = run('dracula')
  expect(a.panel).not.toBe(b.panel)
  expect(a.keyword).not.toBe(b.keyword)
  expect(b.panel).toBe('#282a36')
})
