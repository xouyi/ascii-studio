import { ref } from 'vue'
import { toast } from '@xouyi/elfui'
import {
  deleteProject, listProjects, loadProjectAudio, loadProjectClips, saveProjectSequence, projectFile, saveProjectAudio, projectsAvailable, renameProject, requestPersistence, saveProject, thumbnailOf, updateProject,
  type Project, type ProjectKind,
} from '../ascii/projects'
import { exportProjectFile, importProjectFile } from '../ascii/projectFile'
import type { AudioSpec } from '../ascii/audio/types'
import type { EditSpec } from '../ascii/edit'
import type { SequenceSpec } from '../ascii/sequenceTimeline'
import type { Settings } from '../ascii/settings'

// The saved projects and which one is open. Module state: the sidebar and the app shell look at the same list.

export const projects = ref<Project[]>([])
/** The saved project the current source belongs to, or null (demo scene, unsaved, storage unavailable). */
export const currentProjectId = ref<string | null>(null)
export const projectsSupported = projectsAvailable()

export async function refreshProjects(): Promise<void> {
  if (!projectsSupported) return
  try {
    projects.value = await listProjects()
  } catch (e) {
    console.warn('The local library could not be read.', e)
  }
}

/** Remembers a newly opened file. Returns its project id, or null when it was not kept (too large, storage unavailable). The caller decides whether it is still the current one. */
export async function trackFile(file: File, kind: ProjectKind, settings: Settings, edit?: EditSpec | null): Promise<string | null> {
  if (!projectsSupported) return null
  try {
    const p = await saveProject(file, kind, settings, edit)
    if (!p) return null
    requestPersistence()
    await refreshProjects()
    return p.id
  } catch (e) {
    console.warn('The file could not be saved locally.', e)
    return null
  }
}

/**
 * Saves a camera photo as a normal image project without making it the current one (the camera
 * stays the open, unsaved source). Returns false when it was not kept.
 */
export async function savePhoto(file: File, settings: Settings, edit: EditSpec | null, thumb: Blob | null): Promise<boolean> {
  if (!projectsSupported) return false
  try {
    const p = await saveProject(file, 'image', settings, edit)
    if (!p) return false
    if (thumb) await updateProject(p.id, settings, thumb, edit)
    requestPersistence()
    await refreshProjects()
    return true
  } catch (e) {
    console.warn('The photo could not be saved locally.', e)
    return false
  }
}

/** What a save writes of the audio: a copy of the spec and the clip files as they are at this moment. */
export interface AudioSnapshot {
  spec: AudioSpec
  files: Map<string, Blob>
}

/** What a save writes of a sequence project: the clip list and the clip files as they are now; `spec` null = a single file again (`main`). */
export interface SequenceSnapshot {
  spec: SequenceSpec | null
  files: Map<string, Blob>
  main: File | null
}

const warnedClips = new Set<string>()
let warnedStorage = false

/**
 * Stores the current settings, crop/trim and a fresh thumbnail for the open project. `audio` (a snapshot taken by the
 * caller in the same tick) is written too; leave it out to keep the stored audio untouched (while it is being restored).
 */
export async function saveCurrent(settings: Settings, canvas: HTMLCanvasElement | null | undefined, edit?: EditSpec | null, audio?: AudioSnapshot, seq?: SequenceSnapshot): Promise<void> {
  const id = currentProjectId.value
  if (!id) return
  try {
    const thumb = canvas ? await thumbnailOf(canvas) : null
    // The project may have been closed or deleted while the thumbnail was made.
    if (currentProjectId.value !== id) return
    await updateProject(id, settings, thumb, edit ?? null)
    if (audio) {
      try {
        await saveProjectAudio(id, audio.spec, audio.files)
      } catch (e) {
        console.warn('The audio of the project could not be saved.', e)
      }
    }
    if (seq) {
      try {
        const r = await saveProjectSequence(id, seq.spec, seq.files, seq.main)
        const fresh = r.skipped.filter((c) => !warnedClips.has(c))
        for (const c of fresh) warnedClips.add(c)
        if (fresh.length > 0) toast.info(fresh.length === 1 ? 'One clip is too large to keep in Recent. It stays in this session only.' : `${fresh.length} clips are too large to keep in Recent. They stay in this session only.`)
      } catch (e) {
        console.warn('The clips of the project could not be saved.', e)
        if (!warnedStorage) {
          warnedStorage = true
          toast.info('The clips could not be saved in this browser. They stay in this session only.')
        }
      }
    }
    await refreshProjects()
  } catch (e) {
    console.warn('The project could not be saved.', e)
  }
}

export async function loadProjectFile(p: Project): Promise<File | null> {
  try {
    return await projectFile(p)
  } catch {
    return null
  }
}

/** The stored clip files of a saved project (by clip id); empty when there are none or storage fails. */
export async function loadAudioFiles(p: Project): Promise<Map<string, Blob>> {
  try {
    return await loadProjectAudio(p)
  } catch (e) {
    console.warn('The saved audio could not be read.', e)
    return new Map()
  }
}

/** The stored clip files of a saved sequence project (by clip id); empty when there are none or storage fails. */
export async function loadClipFiles(p: Project): Promise<Map<string, Blob>> {
  try {
    return await loadProjectClips(p)
  } catch (e) {
    console.warn('The saved clips could not be read.', e)
    return new Map()
  }
}

export async function removeProject(id: string): Promise<void> {
  if (currentProjectId.value === id) currentProjectId.value = null
  try {
    await deleteProject(id)
  } finally {
    await refreshProjects()
  }
}

export async function renameSaved(id: string, title: string): Promise<void> {
  try {
    await renameProject(id, title)
  } finally {
    await refreshProjects()
  }
}

/** The project as one .asciiproj file (a zip). */
export function projectToFile(id: string): Promise<Blob> {
  return exportProjectFile(id)
}

/** Adds the project of a .asciiproj file as a new project; throws an Error with the reason when it cannot. */
export async function importProject(file: Blob): Promise<Project> {
  try {
    const p = await importProjectFile(file)
    requestPersistence()
    return p
  } finally {
    await refreshProjects()
  }
}
