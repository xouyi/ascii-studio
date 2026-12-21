import { expect, test } from 'bun:test'
import { LOOK_HINTS } from './lookHints'
import { LOOK_SEARCH, searchLook } from './lookSearch'
import { DEFAULT_SETTINGS } from './settings'

const app = await Bun.file(new URL('../components/AppearanceTab.vue', import.meta.url)).text()

test('every searchable key is a hint key (or Finish) and a Settings key (or paletteColors)', () => {
  for (const { key } of LOOK_SEARCH) {
    expect(key === 'finish' || key in LOOK_HINTS).toBe(true)
    expect(key === 'finish' || key === 'paletteColors' || key in DEFAULT_SETTINGS).toBe(true)
  }
})

test('the controls in AppearanceTab and LOOK_SEARCH list the same keys', () => {
  const inSource = new Set([...app.matchAll(/data-setting="(\w+)"/g)].map((m) => m[1]))
  expect([...inSource].sort()).toEqual(LOOK_SEARCH.map((x) => x.key).sort())
})

test('hidden settings are not listed', () => {
  const keys = (qr: boolean, region: boolean) => searchLook('', { qr, region, look: DEFAULT_SETTINGS, layout: DEFAULT_SETTINGS }).map((x) => x.key)
  expect(keys(true, false)).not.toContain('brightness')
  expect(keys(false, true)).not.toContain('cols')
  expect(keys(false, false)).toContain('cols')
  expect(searchLook('tone', { qr: false, region: false, look: DEFAULT_SETTINGS, layout: DEFAULT_SETTINGS }).map((x) => x.key)).toContain('gamma')
})
