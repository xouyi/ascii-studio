import { test, expect } from 'bun:test'
import { crc32Update, readZip, zipBlob } from './zip'

test('crc32 of 123456789', () => {
  expect(crc32Update(0, new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
})

test('round trip with an empty entry and a utf-8 name', async () => {
  const zip = await zipBlob([{ name: 'a/Ünï.txt', data: new Blob(['hello']) }, { name: 'empty', data: new Blob([]) }])
  const out = await readZip(zip)
  expect([...out.keys()]).toEqual(['a/Ünï.txt', 'empty'])
  expect(await out.get('a/Ünï.txt')!.text()).toBe('hello')
  expect(out.get('empty')!.size).toBe(0)
})

test('rejects a truncated file and a compressed entry', async () => {
  const zip = await zipBlob([{ name: 'a', data: new Blob(['hello']) }])
  expect(readZip(zip.slice(0, zip.size - 10))).rejects.toThrow()
  const bytes = new Uint8Array(await zip.arrayBuffer())
  const cd = bytes.length - 22 - 46 - 1
  new DataView(bytes.buffer).setUint16(cd + 10, 8, true)
  expect(readZip(new Blob([bytes]))).rejects.toThrow('Compressed')
})
