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
  expect(project.audio?.code).toEqual({ ...code, buildMode: 'flow', typing: 0, theme: 'midnight', sections: [], ai: null }) // saved before the build styles and the typing time existed
})

test('a project keeps the AI result, its sections and the build style', () => {
  const sections = [{ name: 'moon', on: true, line: 0, boxes: [{ x: 70, y: 10, w: 10, h: 10 }], shape: 'ellipse', reveal: 'radial', kind: 'draw' }]
  const code = { on: true, file: 'a.ts', code: 'x', height: 35, hud: true, theme: 'nord', buildMode: 'parts', typing: 0, sections, ai: { file: 'a.ts', code: 'x', sections, model: 'm', at: 5 } }
  const json = JSON.stringify({ app: 'ascii-studio', version: 1, name: 'x.png', kind: 'image', fileType: 'image/png', audio: { code } })
  const { project } = buildImport(json, new Map([['file', new Blob(['abc'])]]), 'p_new', 5)
  expect(project.audio?.code).toEqual(code as never)
})
