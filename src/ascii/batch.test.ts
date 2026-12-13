import { test, expect } from 'bun:test'
import { batchConvert, batchNames, MAX_BATCH } from './batch'

test('names: extension swapped, duplicates numbered', () => {
  expect(batchNames(['a.jpg', 'a.png', 'a.webp', 'b'])).toEqual(['a.png', 'a (2).png', 'a (3).png', 'b.png'])
})

test('names: several dots, dotfiles, case', () => {
  expect(batchNames(['my.photo.v2.jpeg', '.hidden', 'A.png', 'a.PNG'])).toEqual(['my.photo.v2.png', '.hidden.png', 'A.png', 'a (2).png'])
})

test('batchConvert skips failures, reports progress, caps the count', async () => {
  const files = Array.from({ length: MAX_BATCH + 5 }, (_, i) => new File(['x'], `p${i}.jpg`))
  const seen: number[] = []
  const r = await batchConvert(files, async (f) => { if (f.name === 'p1.jpg') throw new Error('bad'); return new Blob(['png']) }, (d) => seen.push(d))
  expect(r.done).toBe(MAX_BATCH - 1)
  expect(r.failed).toEqual(['p1.jpg'])
  expect(seen.at(-1)).toBe(MAX_BATCH)
})

test('batchConvert stops when aborted', async () => {
  const c = new AbortController()
  const p = batchConvert([new File(['x'], 'a.jpg'), new File(['x'], 'b.jpg')], async () => { c.abort(); return new Blob() }, undefined, c.signal)
  expect(p).rejects.toThrow('Cancelled.')
})
