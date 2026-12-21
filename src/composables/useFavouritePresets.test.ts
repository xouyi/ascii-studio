import { expect, test } from 'bun:test'
import { parseFavourites, toggleFavourite } from './useFavouritePresets'

const known = new Set(['a', 'b', 'c'])

test('toggle adds in order and removes', () => {
  let l = toggleFavourite([], 'b')
  l = toggleFavourite(l, 'a')
  expect(l).toEqual(['b', 'a'])
  expect(toggleFavourite(l, 'b')).toEqual(['a'])
})

test('parse keeps order and prunes unknown, repeated and bad data', () => {
  expect(parseFavourites('["c","x","a","c",3]', known)).toEqual(['c', 'a'])
  expect(parseFavourites('{"a":1}', known)).toEqual([])
  expect(parseFavourites('nope', known)).toEqual([])
  expect(parseFavourites(null, known)).toEqual([])
})
