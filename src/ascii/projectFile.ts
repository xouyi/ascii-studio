// A project as one file on disk (.asciiproj, a zip): project.json plus every blob the project owns.

import { insertProject, listProjects, loadProjectAudio, loadProjectClips, projectFile, revive, MAX_PROJECT_FILE, type Project } from './projects'
import { readZip, zipBlob } from './zip'

const APP = 'ascii-studio'
const VERSION = 1
const JSON_NAME = 'project.json'

export async function exportProjectFile(id: string): Promise<Blob> {
  const p = (await listProjects()).find((x) => x.id === id)
  if (!p) throw new Error('The project no longer exists.')
  const entries: { name: string; data: Blob }[] = []
  const json = { app: APP, version: VERSION, name: p.name, title: p.title, kind: p.kind, fileType: p.fileType, settings: p.settings, edit: p.edit, audio: p.audio, audioFiles: p.audioFiles }
  entries.push({ name: JSON_NAME, data: new Blob([JSON.stringify(json)], { type: 'application/json' }) })
  const main = await projectFile(p)
  if (main) entries.push({ name: 'file', data: main })
  const audio = await loadProjectAudio(p)
  const seen = new Set<string>()
  for (const [clipId, blob] of audio) {
    const owner = p.audioFiles?.[clipId]
    if (!owner || seen.has(owner)) continue
    seen.add(owner)
    entries.push({ name: `audio/${owner}`, data: blob })
  }
  for (const [clipId, blob] of await loadProjectClips(p)) entries.push({ name: `clips/${clipId}`, data: blob })
  return zipBlob(entries)
}

/** Checks the marker and version of a project.json and returns its content. Throws an Error with an English message. */
export function parseProjectJson(text: string): Record<string, unknown> {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('project.json is not valid.')
  }
  const r = raw as Record<string, unknown> | null
  if (!r || typeof r !== 'object' || r.app !== APP) throw new Error('This is not an ASCII Studio project file.')
  if (typeof r.version !== 'number' || !Number.isInteger(r.version) || r.version < 1) throw new Error('This project file has an unknown version.')
  if (r.version > VERSION) throw new Error('This project was saved by a newer version of ASCII Studio.')
  return r
}

export interface ProjectImport {
  project: Project
  main: Blob | null
  /** By owner clip id. */
  audio: Map<string, Blob>
  /** By sequence clip id. */
  clips: Map<string, Blob>
}

/** Turns a project.json and the other entries of a project file into a validated new project and the blobs to store. Pure. */
export function buildImport(jsonText: string, entries: Map<string, Blob>, id: string, now: number): ProjectImport {
  const r = parseProjectJson(jsonText)
  const project = revive({ id, name: typeof r.name === 'string' && r.name ? r.name : 'Untitled', title: r.title, kind: r.kind, fileType: r.fileType, settings: r.settings, edit: r.edit, audio: r.audio, audioFiles: r.audioFiles, createdAt: now, updatedAt: now })
  if (!project) throw new Error('This is not an ASCII Studio project file.')
  const take = (name: string): Blob | null => {
    const b = entries.get(name)
    if (b && b.size > MAX_PROJECT_FILE) throw new Error(`"${name}" is too large to keep.`)
    return b ?? null
  }
  const clips = new Map<string, Blob>()
  const seq = project.edit?.seq
  let main: Blob | null = null
  if (seq) {
    seq.clips = seq.clips.filter((c) => {
      const b = take(`clips/${c.id}`)
      if (b) clips.set(c.id, b)
      return !!b
    })
    if (seq.clips.length === 0) throw new Error('The project file has none of its clips.')
    project.fileSize = [...clips.values()].reduce((n, b) => n + b.size, 0)
    project.fileKey = `seq|${id}`
  } else {
    main = take('file')
    if (!main) throw new Error('The project file has no picture or video.')
    project.fileSize = main.size
    project.fileKey = `import|${id}`
  }
  const audio = new Map<string, Blob>()
  if (project.audio && project.audioFiles) {
    const ids = new Set(project.audio.clips.map((c) => c.id))
    const owners: Record<string, string> = {}
    project.audio.clips = project.audio.clips.filter((c) => {
      const owner = project.audioFiles![c.id]
      if (!owner || !ids.has(owner)) return false
      if (!audio.has(owner)) {
        const b = take(`audio/${owner}`)
        if (!b) return false
        audio.set(owner, b)
      }
      owners[c.id] = owner
      return true
    })
    project.audioFiles = owners
    project.audioBytes = [...audio.values()].reduce((n, b) => n + b.size, 0)
  }
  return { project, main, audio, clips }
}

export async function importProjectFile(file: Blob): Promise<Project> {
  const entries = await readZip(file)
  const json = entries.get(JSON_NAME)
  if (!json || json.size > 8 * 1024 * 1024) throw new Error('This is not an ASCII Studio project file.')
  const now = Date.now()
  const id = `p_${now.toString(36)}${Math.random().toString(36).slice(2, 8)}`
  const { project, main, audio, clips } = buildImport(await json.text(), entries, id, now)
  await insertProject(project, main, audio, clips)
  return project
}
