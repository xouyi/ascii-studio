import { expect, test } from 'bun:test'
import { PRESETS } from '../ascii/settings'
import { pickOther } from './useLookPreview'

test('pickOther skips active looks', () => {
  const [a, b] = PRESETS
  expect(pickOther([a!, b!], new Set([a!.id]), () => 0)).toBe(b!)
  expect(pickOther([a!], new Set([a!.id]))).toBeNull()
})
