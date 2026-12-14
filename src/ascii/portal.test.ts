import { expect, test } from 'bun:test'
import { createPortal, euro, portalQuad, smooth, stepPortal, type Hand } from './portal'

/** A hand with its wrist at (x, y), the middle knuckle `size` above it, thumb tip and index tip as given. */
function hand(x: number, y: number, thumb: [number, number], index: [number, number], size = 0.1): Hand {
  const h = Array.from({ length: 21 }, () => ({ x, y }))
  h[9] = { x, y: y - size }
  h[4] = { x: thumb[0], y: thumb[1] }
  h[8] = { x: index[0], y: index[1] }
  return h
}
/** A hand whose fingertips are at (x, y -/+ 0.05). */
const at = (x: number, y = 0.5) => hand(x, y + 0.1, [x, y + 0.05], [x, y - 0.05])

test('corners go around the window in order, whichever hand comes first', () => {
  const l = at(0.2)
  const r = at(0.8)
  const want = [
    { x: 0.2, y: 0.45 },
    { x: 0.8, y: 0.45 },
    { x: 0.8, y: 0.55 },
    { x: 0.2, y: 0.55 },
  ]
  expect(portalQuad([l, r])).toEqual(want)
  expect(portalQuad([r, l])).toEqual(want)
})

test('a tilted pair still gives a quad that does not cross itself', () => {
  const l = hand(0.2, 0.7, [0.2, 0.3], [0.25, 0.6]) // thumb above the index
  const r = hand(0.8, 0.4, [0.8, 0.5], [0.75, 0.2])
  const q = portalQuad([r, l])!
  expect(q[0].x).toBeLessThan(q[1].x)
  expect(q[3].x).toBeLessThan(q[2].x)
  expect(q[0].y).toBeLessThan(q[3].y)
  expect(q[1].y).toBeLessThan(q[2].y)
  expect(q[0]).toEqual({ x: 0.2, y: 0.3 })
})

test('no hands give no window; one hand gives a square on its corner between thumb and index', () => {
  expect(portalQuad([])).toBeNull()
  const q = portalQuad([at(0.5)])! // thumb at (0.5, 0.55), index at (0.5, 0.45)
  expect(q[0]).toEqual({ x: 0.5, y: 0.55 })
  expect(q[2]).toEqual({ x: 0.5, y: 0.45 })
  expect(Math.abs(q[1].x - q[3].x)).toBeCloseTo(0.1) // as wide as it is tall
  expect(q[1].y).toBeCloseTo(0.5)
  // a picture twice as wide as high: half the normalized width is the same width on screen
  expect(Math.abs(portalQuad([at(0.5)], 2)![1].x - portalQuad([at(0.5)], 2)![3].x)).toBeCloseTo(0.05)
})

test('smoothing converges, and two half steps equal one whole step', () => {
  expect(smooth(0, 1, 10, 0.1)).toBeCloseTo(1)
  expect(smooth(smooth(0, 1, 0.05, 0.1), 1, 0.05, 0.1)).toBeCloseTo(smooth(0, 1, 0.1, 0.1), 12)
})

function run(s: ReturnType<typeof createPortal>, hands: Hand[], seconds: number, dt = 1 / 30) {
  let q = null
  for (let t = 0; t < seconds; t += dt) q = stepPortal(s, hands, dt)
  return q
}

test('the window is there as soon as hands are seen, apart from the start too, and follows them', () => {
  const s = createPortal()
  const q = run(s, [at(0.1), at(0.9)], 1)!
  expect(q[0].x).toBeCloseTo(0.1, 1)
  expect(q[1].x).toBeCloseTo(0.9, 1)
  const near = run(s, [at(0.4), at(0.6)], 1)!
  expect(near[1].x - near[0].x).toBeCloseTo(0.2, 1)
  expect(run(s, [at(0.5)], 1)).not.toBeNull() // one hand left: the small window of that hand
})

test('lost hands are held for a moment, then the window closes', () => {
  const s = createPortal()
  run(s, [at(0.1), at(0.9)], 1)
  expect(run(s, [], 0.2)).not.toBeNull()
  expect(run(s, [], 1.5)).toBeNull()
  expect(s.shown).toBeNull()
})

test('the filter calms a trembling finger and still follows a fast one', () => {
  let still = null
  let moving = null
  let worst = 0
  for (let i = 0; i < 90; i++) {
    still = euro(still, 0.5 + (i % 2 ? 0.004 : -0.004), 1 / 30) // 8 thousandths of jitter
    if (i > 30) worst = Math.max(worst, Math.abs(still.v - 0.5))
    moving = euro(moving, i / 90, 1 / 30) // across the picture in three seconds
  }
  expect(worst).toBeLessThan(0.002)
  expect(Math.abs(moving!.v - 89 / 90)).toBeLessThan(0.02)
})

test('a hand that drops out for a moment keeps its place, and a tiny false hand is ignored', () => {
  const s = createPortal()
  const before = run(s, [at(0.1), at(0.9)], 1)!
  // the left hand is missed for 0.2 s: the window stays a wide quad, it does not collapse onto the right hand
  const during = run(s, [at(0.9)], 0.2)!
  expect(during[0].x).toBeCloseTo(before[0].x, 1)
  expect(during[1].x).toBeCloseTo(before[1].x, 1)
  // a face found as a "hand" a hundredth of the picture large changes nothing
  const ghost = hand(0.5, 0.2, [0.5, 0.21], [0.5, 0.19], 0.01)
  const withGhost = run(s, [at(0.1), at(0.9), ghost], 0.5)!
  expect(withGhost[0].x).toBeCloseTo(0.1, 1)
  expect(withGhost[1].x).toBeCloseTo(0.9, 1)
})

test('going from two hands to one glides to the small window instead of jumping', () => {
  const s = createPortal()
  const wide = run(s, [at(0.1), at(0.9)], 1)!
  run(s, [at(0.9)], 0.3 + 1 / 30) // the left hand is given up
  const next = stepPortal(s, [at(0.9)], 1 / 30)!
  expect(next[1].x - next[0].x).toBeGreaterThan((wide[1].x - wide[0].x) / 2) // still most of the way out
  const later = run(s, [at(0.9)], 1)!
  expect(Math.abs(later[1].x - later[3].x)).toBeCloseTo(0.1, 1) // the one-hand square
})
