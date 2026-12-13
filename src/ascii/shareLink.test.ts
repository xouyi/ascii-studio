import { expect, test } from 'bun:test'
import { encodeLook, parseShareHash } from './shareLink'
import { captureLook } from './userPresets'
import { DEFAULT_SETTINGS } from './settings'

const look = captureLook(DEFAULT_SETTINGS)

test('a look round-trips', () => {
  expect(parseShareHash(`#look=${encodeLook(look)}`)).toEqual({ kind: 'look', look })
})

test('bad input', () => {
  expect(parseShareHash('#look=v1.!!!').kind).toBe('invalid')
  expect(parseShareHash('#other').kind).toBe('none')
  expect(parseShareHash(`#look=${encodeLook({ ...look, glow: 9999 })}`).kind).toBe('invalid')
})
