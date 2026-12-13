import { test, expect } from 'bun:test'
import { moveEdge, moveRange, sliceTimes } from './loopRange'

test('moving an edge clamps instead of shortening below the minimum', () => {
  const r = { start: 2, end: 4 }
  expect(moveEdge(r, 'start', 3.99, 10)).toEqual({ start: 3.9, end: 4 })
  expect(moveEdge(r, 'start', -1, 10)).toEqual({ start: 0, end: 4 })
  expect(moveEdge(r, 'end', 2.01, 10).end).toBeCloseTo(2.1)
  expect(moveEdge(r, 'end', 99, 10)).toEqual({ start: 2, end: 10 })
})

test('moving the whole range keeps its length inside the timeline', () => {
  const r = { start: 2, end: 4 }
  expect(moveRange(r, 1, 10)).toEqual({ start: 3, end: 5 })
  expect(moveRange(r, -5, 10)).toEqual({ start: 0, end: 2 })
  expect(moveRange(r, 20, 10)).toEqual({ start: 8, end: 10 })
})

test('slicing frame times starts at 0', () => {
  expect(sliceTimes([0, 1, 2, 3, 4], 1.5, 3.5)).toEqual([0.5, 1.5])
  expect(sliceTimes([0, 1, 2], 1, 2)).toEqual([0])
})
