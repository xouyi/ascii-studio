import { expect, test } from 'bun:test'
import { loopMap, repeatFrameTimes } from './loopSource'

test('looped seeks land on frame i of each pass', () => {
  const times = Array.from({ length: 10 }, (_, i) => i / 10)
  const total = 3.5
  const all = repeatFrameTimes(times, 1, total)
  expect(all.length).toBe(35)
  all.forEach((t, n) => {
    const { local } = loopMap(t, 1, total)
    // last start time <= local + 1e-6, as LoopSource.seek nudges it
    let found = -1
    times.forEach((s, i) => { if (s <= local + 1e-6) found = i })
    expect(found).toBe(n % 10)
  })
})
