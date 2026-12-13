import { expect, test } from 'bun:test'
import { activeRegion, regionWeight, type RegionBase } from './regions'

const base: RegionBase = { id: 'a', name: '', start: 0, end: 0, fadeIn: 0, fadeOut: 0, enabled: true, toEnd: false }

test('a region running to the end still counts at the very end', () => {
  const r = { ...base, start: 5, end: 10, toEnd: true }
  expect(regionWeight(r, 10, 10)).toBeGreaterThan(0)
  expect(activeRegion([r], 10, 10)?.region).toBe(r)
})

test('a region that ended earlier has no weight at the end', () => {
  const r = { ...base, start: 2, end: 4 }
  expect(regionWeight(r, 10, 10)).toBe(0)
  expect(activeRegion([r], 10, 10)).toBeNull()
})
