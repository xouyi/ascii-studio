import { test, expect } from 'bun:test'
import { buildImport, parseProjectJson } from './projectFile'

test('rejects a wrong marker and a newer version', () => {
  expect(() => parseProjectJson(JSON.stringify({ app: 'other', version: 1 }))).toThrow('not an ASCII Studio')
  expect(() => parseProjectJson(JSON.stringify({ app: 'ascii-studio', version: 2 }))).toThrow('newer')
  expect(() => parseProjectJson('nope')).toThrow()
  expect(parseProjectJson(JSON.stringify({ app: 'ascii-studio', version: 1 })).version).toBe(1)
})

test('builds a new project from its entries', () => {
  const json = JSON.stringify({ app: 'ascii-studio', version: 1, name: 'x.png', kind: 'image', fileType: 'image/png' })
  const { project, main } = buildImport(json, new Map([['file', new Blob(['abc'])]]), 'p_new', 5)
  expect(project.id).toBe('p_new')
  expect(project.fileSize).toBe(3)
  expect(main?.size).toBe(3)
  expect(() => buildImport(json, new Map(), 'p_new', 5)).toThrow()
})

test('a project keeps its code panel', () => {
  const code = { on: true, file: 'a.ts', code: 'x', height: 35, hud: true }
  const json = JSON.stringify({ app: 'ascii-studio', version: 1, name: 'x.png', kind: 'image', fileType: 'image/png', audio: { code } })
  const { project } = buildImport(json, new Map([['file', new Blob(['abc'])]]), 'p_new', 5)
  expect(project.audio?.code).toEqual({ ...code, build: true, typing: 0, theme: 'midnight', sections: [] }) // saved before the build and the typing time existed
})
