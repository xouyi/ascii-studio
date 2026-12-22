import { expect, test } from 'bun:test'
import { projectBytes, revive } from './projects'

const base = { id: 'p1', name: 'a.png', fileSize: 10 }

test('an image set keeps its picture names and counts their bytes', () => {
  const p = revive({ ...base, set: ['b.png', 'c.png'], setBytes: 20 })!
  expect(p.set).toEqual(['b.png', 'c.png'])
  expect(projectBytes(p)).toBe(30)
})

test('a broken set field is dropped', () => {
  expect(revive({ ...base, set: [1, 'x'] })!.set).toBeUndefined()
  expect(revive(base)!.set).toBeUndefined()
})
