import { expect, test } from 'bun:test'
import { parseLive } from './liveParam'

test('parseLive accepts only camera and screen', () => {
  expect(parseLive('?live=camera')).toBe('camera')
  expect(parseLive('?x=1&live=screen')).toBe('screen')
  for (const s of ['', '?live=', '?live=Camera', '?live=video', '?demo=1']) expect(parseLive(s)).toBeNull()
})
