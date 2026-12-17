import { expect, test } from 'bun:test'
import type { AsciiFrame } from './convert'
import { buildPlayerHtml, frameHtml } from './exportPlayer'
import type { MarkupInput } from './exportMarkup'
import type { RenderOptions } from './render'

const shell: MarkupInput = {
  frame: { cols: 2, rows: 1, glyph: Uint16Array.from([1, 2]), rgb: Uint8ClampedArray.from([255, 0, 0, 0, 255, 0]), lum: new Uint8Array(2) } as AsciiFrame,
  render: { ramp: [' ', '<', '&'], colorMode: 'color', minBrightness: 0, vivid: 0, bgColor: '#000000', monoColor: '#ffffff', fontFamily: 'monospace', fontSize: 10, bold: false, transparentBg: false } as unknown as RenderOptions,
  charAspect: 0.6,
  odd: new Set(),
}
const dataOf = (doc: string) => /<script type="application\/json" id="d">([\s\S]*?)<\/script>/.exec(doc)![1]!

test('the JSON block round-trips', () => {
  const frames = [{ html: '<span style="color:#f00">a&amp;b</span>', delay: 40 }, { html: 'x', delay: 60 }]
  expect(JSON.parse(dataOf(buildPlayerHtml(frames, shell)))).toEqual([[frames[0]!.html, 40], ['x', 60]])
})

test('</script and <!-- cannot end or confuse the data block', () => {
  const doc = buildPlayerHtml([{ html: '</script><!-- </SCRIPT x', delay: 40 }], shell)
  const data = dataOf(doc)
  expect(data.toLowerCase()).not.toContain('</script')
  expect(data).not.toContain('<!--')
  expect(JSON.parse(data)[0][0]).toBe('</script><!-- </SCRIPT x')
  expect(doc.match(/<script/g)?.length).toBe(2)
})

test('identical neighbouring frames merge and their delays add up', () => {
  const doc = buildPlayerHtml([{ html: 'a', delay: 40 }, { html: 'a', delay: 60 }, { html: 'b', delay: 20 }, { html: 'a', delay: 10 }], shell)
  expect(JSON.parse(dataOf(doc))).toEqual([['a', 100], ['b', 20], ['a', 10]])
})

test('the art is escaped like the single-frame export and the file makes no external requests', () => {
  const h = frameHtml(shell)
  expect(h).toBe('<span style="color:#ff0000">&lt;</span><span style="color:#00ff00">&amp;</span>')
  expect(buildPlayerHtml([{ html: h, delay: 40 }], shell)).not.toMatch(/https?:\/\//)
})

test('"$&" and "$\'" in the art are data, not replace patterns', () => {
  const html = "a$&b$'c$`d$$e"
  expect(JSON.parse(dataOf(buildPlayerHtml([{ html, delay: 40 }], shell)))[0][0]).toBe(html)
})
