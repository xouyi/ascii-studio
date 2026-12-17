import { test, expect } from 'bun:test'
import { cleanFontLabel, fontIdOfFamily, isUserFontId, newFontId, userFontFamily } from './fonts'
import { DEFAULT_SETTINGS, FONTS, getFont, sanitizeSettings } from './settings'

test('labels are cleaned and cut to 40 characters', () => {
  expect(cleanFontLabel('My Font.ttf')).toBe('My Font')
  expect(cleanFontLabel('a<b>"c"\n\td.woff2')).toBe('a b c d')
  expect(cleanFontLabel('x'.repeat(60) + '.otf')).toHaveLength(40)
  expect(cleanFontLabel('.ttf')).toBe('Custom font')
})

test('new ids are valid', () => {
  expect(isUserFontId(newFontId())).toBe(true)
})

test('validation accepts user ids and rejects look-alikes', () => {
  const ok = 'uf_0123456789ab'
  expect(sanitizeSettings({ fontId: ok }).fontId).toBe(ok)
  expect(sanitizeSettings({ fontId: 'courier' }).fontId).toBe('courier')
  for (const bad of ['uf_xyz', 'uf_0123456789abc', 'uf_0123456789AB', 'courier2', 'mono ', 'UF_0123456789ab', 'x', 5])
    expect(sanitizeSettings({ fontId: bad }).fontId).toBe(DEFAULT_SETTINGS.fontId)
})

test('family names are CSS-safe and round-trip', () => {
  const id = 'uf_0123456789ab'
  const fam = userFontFamily(id, FONTS[0]!.family)
  expect(fam).toBe(`"ascii-${id}", ${FONTS[0]!.family}`)
  expect(fontIdOfFamily(fam)).toBe(id)
  expect(fontIdOfFamily(FONTS[0]!.family)).toBeNull()
  expect(/^"ascii-uf_[0-9a-f]{12}"/.test(fam)).toBe(true)
})

test('an unknown or not yet loaded user font falls back to the default', () => {
  expect(getFont('uf_0123456789ab')).toBe(FONTS[0]!)
  expect(getFont('nonsense')).toBe(FONTS[0]!)
  expect(getFont('courier').id).toBe('courier')
})
