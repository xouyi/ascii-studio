// Saved work, kept in the browser (IndexedDB): the original file and the settings used on it, so
// a piece can be opened again, edited and exported. Nothing is rendered ahead of time and nothing
// leaves the device. Framework-free.

import { mediaKind } from './mediaFiles'
import { cloneEdit, defaultEdit, isDefaultEdit, sanitizeEdit, type EditSpec } from './edit'
import { MAX_SEQ_CLIPS, type SequenceSpec } from './sequenceTimeline'
import { sanitizeSettings, type Settings } from './settings'
import { defaultAudioSpec, sanitizeAudioSpec, type AudioSpec } from './audio/types'

export type ProjectKind = 'image' | 'gif' | 'video'

export interface Project {
  id: string
  /** The file name it was made from. Used as the file name when the file is restored and exported. */
  name: string
  /** A name given by the user, shown in the list. Empty: the file name is shown. */
  title: string
  kind: ProjectKind
  fileType: string
  fileSize: number
  /** Identifies the same file picked again (name, size and modification time). */
  fileKey: string
  createdAt: number
  updatedAt: number
  settings: Settings
  /** Crop and trim of this project; absent on projects saved before they existed and on unedited ones. */
  edit?: EditSpec
  /** Added audio, mix and Audio FX; absent on projects saved before they existed and when there is nothing but defaults. */
  audio?: AudioSpec
  /** Which stored blob holds each clip's file: clip id -> owner clip id (split / duplicated clips share one blob, see planAudioFiles). */
  audioFiles?: Record<string, string>
  /** Bytes of the stored audio blobs, for the storage limits. */
  audioBytes?: number
  /** An image set: the names of its other pictures, in order (stored under clip keys `set<i>`). Absent on a single picture. */
  set?: string[]
  /** Bytes of those other pictures, for the storage limits. */
  setBytes?: number
  /** Small picture of the ASCII result for the list; not an export. */
  thumb: Blob | null
}

export const MAX_TITLE = 60

/** What the list shows for a project. */
export function projectTitle(p: Pick<Project, 'name' | 'title'>): string {
  return p.title || p.name
}

const DB_NAME = 'ascii-studio'
const DB_VERSION = 1
const META = 'projects'
const FILES = 'files'

/** Larger files are not kept: they would fill the browser's storage after a handful of uses. */
export const MAX_PROJECT_FILE = 250 * 1024 * 1024
/** The oldest projects are dropped beyond these limits. */
export const MAX_PROJECTS = 30
const MAX_TOTAL_BYTES = 1024 * 1024 * 1024

let dbTask: Promise<IDBDatabase> | null = null

export function projectsAvailable(): boolean {
  return typeof indexedDB !== 'undefined'
}

function open(): Promise<IDBDatabase> {
  dbTask ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'id' })
      if (!db.objectStoreNames.contains(FILES)) db.createObjectStore(FILES)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('The local library could not be opened.'))
    req.onblocked = () => reject(new Error('The local library is in use by another tab.'))
  })
  // A failed open (private mode, blocked storage) may work later, so it is not remembered.
  dbTask.catch(() => (dbTask = null))
  return dbTask
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('The local library could not be written.'))
    tx.onabort = () => reject(tx.error ?? new Error('The local library is full or unavailable.'))
  })
}

function ask<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

/** Stored records come back as plain data; settings are validated like any other outside input. */
export function revive(raw: unknown): Project | null {
  const r = raw as Partial<Project> | null
  if (!r || typeof r.id !== 'string' || typeof r.name !== 'string') return null
  const kind: ProjectKind = r.kind === 'gif' || r.kind === 'video' ? r.kind : 'image'
  return {
    id: r.id,
    name: r.name,
    title: typeof r.title === 'string' ? r.title.trim().slice(0, MAX_TITLE) : '',
    kind,
    fileType: typeof r.fileType === 'string' ? r.fileType : '',
    fileSize: typeof r.fileSize === 'number' ? r.fileSize : 0,
    fileKey: typeof r.fileKey === 'string' ? r.fileKey : '',
    createdAt: typeof r.createdAt === 'number' ? r.createdAt : 0,
    updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : 0,
    settings: sanitizeSettings(r.settings),
    ...editField(sanitizeEdit(r.edit)),
    ...audioField(r),
    ...(Array.isArray(r.set) && r.set.every((n) => typeof n === 'string') ? { set: r.set, setBytes: typeof r.setBytes === 'number' ? r.setBytes : 0 } : {}),
    thumb: r.thumb instanceof Blob ? r.thumb : null,
  }
}

/** The `edit` field of a record: present only when there is something to apply. */
function editField(e: EditSpec | null | undefined): { edit?: EditSpec } {
  return e && !isDefaultEdit(e) ? { edit: cloneEdit(e) } : {}
}

/** The audio fields of a stored record, validated; absent when there is nothing to restore. */
function audioField(r: Partial<Project>): Pick<Project, 'audio' | 'audioFiles' | 'audioBytes'> {
  if (!r.audio) return {}
  const spec = sanitizeAudioSpec(r.audio)
  const map: Record<string, string> = {}
  const raw = r.audioFiles
  if (raw && typeof raw === 'object') {
    for (const c of spec.clips) {
      const owner = (raw as Record<string, unknown>)[c.id]
      if (typeof owner === 'string' && owner) map[c.id] = owner
    }
  }
  return { audio: spec, audioFiles: map, audioBytes: typeof r.audioBytes === 'number' && r.audioBytes > 0 ? r.audioBytes : 0 }
}

function withoutEdit(p: Project): Project {
  const { edit: _edit, ...rest } = p
  return rest
}

export function fileKeyOf(file: File): string {
  return `${file.name}|${file.size}|${file.lastModified}`
}

/** Every saved project, most recently changed first. */
export async function listProjects(): Promise<Project[]> {
  const db = await open()
  const all = await ask(db.transaction(META).objectStore(META).getAll())
  return all
    .map(revive)
    .filter((p): p is Project => p !== null)
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

/** The original file of a project, or null when it is gone. */
export async function projectFile(p: Project): Promise<File | null> {
  const db = await open()
  const blob = await ask(db.transaction(FILES).objectStore(FILES).get(p.id))
  return blob instanceof Blob ? new File([blob], p.name, { type: p.fileType || blob.type }) : null
}

/**
 * Saves a newly opened file with its settings. Returns the project, or null when the file is too
 * large to keep. A file that is already saved is reused: its settings are replaced and it moves to the top.
 */
export async function saveProject(file: File, kind: ProjectKind, settings: Settings, edit?: EditSpec | null): Promise<Project | null> {
  if (file.size > MAX_PROJECT_FILE) return null
  const db = await open()
  const key = fileKeyOf(file)
  const now = Date.now()
  // A sequence project never matches a file: opening a file again must not overwrite its clip list.
  const existing = (await listProjects()).find((p) => p.fileKey === key && !p.edit?.seq)
  const project: Project = existing
    ? { ...withoutEdit(existing), settings: { ...settings }, ...editField(edit), updatedAt: now }
    : {
        id: `p_${now.toString(36)}${Math.random().toString(36).slice(2, 8)}`,
        name: file.name || 'Untitled',
        title: '',
        kind,
        fileType: file.type,
        fileSize: file.size,
        fileKey: key,
        createdAt: now,
        updatedAt: now,
        settings: { ...settings },
        ...editField(edit),
        thumb: null,
      }
  const tx = db.transaction([META, FILES], 'readwrite')
  tx.objectStore(META).put(project)
  if (!existing) tx.objectStore(FILES).put(file, project.id)
  await done(tx)
  await prune(project.id)
  return project
}

/** Stores a project made from a project file, with all its blobs, in one transaction. */
export async function insertProject(p: Project, main: Blob | null, audio: ReadonlyMap<string, Blob>, clips: ReadonlyMap<string, Blob>): Promise<void> {
  const db = await open()
  const tx = db.transaction([META, FILES], 'readwrite')
  tx.objectStore(META).put(p)
  const store = tx.objectStore(FILES)
  if (main) store.put(main, p.id)
  for (const [owner, b] of audio) store.put(b, audioKey(p.id, owner))
  for (const [clipId, b] of clips) store.put(b, clipKey(p.id, clipId))
  await done(tx)
  await prune(p.id)
}

/** Writes changed settings, crop/trim (and a fresh thumbnail, when given) to a saved project. */
export async function updateProject(id: string, settings: Settings, thumb?: Blob | null, edit?: EditSpec | null): Promise<void> {
  const db = await open()
  const tx = db.transaction(META, 'readwrite')
  const store = tx.objectStore(META)
  const current = revive(await ask(store.get(id)))
  if (current) {
    // `edit` left out keeps the stored one; null or an unedited spec clears it. The clip list of a sequence is owned by
    // saveProjectSequence: it is kept as stored here, whatever `edit` says.
    const stored = current.edit?.seq ?? null
    const merged = edit ? { ...cloneEdit(edit), seq: stored } : stored ? { ...defaultEdit(), seq: stored } : null
    const next = edit === undefined ? current : { ...withoutEdit(current), ...editField(merged) }
    store.put({ ...next, settings: { ...settings }, thumb: thumb ?? current.thumb, updatedAt: Date.now() })
  }
  await done(tx)
}

/** Sets the name shown in the list; an empty name goes back to the file name. Leaves the order alone. */
export async function renameProject(id: string, title: string): Promise<void> {
  const db = await open()
  const tx = db.transaction(META, 'readwrite')
  const store = tx.objectStore(META)
  const current = revive(await ask(store.get(id)))
  if (current) store.put({ ...current, title: title.trim().slice(0, MAX_TITLE) })
  await done(tx)
}

export async function deleteProject(id: string): Promise<void> {
  const db = await open()
  const tx = db.transaction([META, FILES], 'readwrite')
  tx.objectStore(META).delete(id)
  tx.objectStore(FILES).delete(id)
  tx.objectStore(FILES).delete(audioKeyRange(id))
  tx.objectStore(FILES).delete(clipKeyRange(id))
  await done(tx)
}

/** Drops the oldest projects beyond the count and size limits; `keep` is never dropped. */
async function prune(keep: string): Promise<void> {
  const all = await listProjects()
  let bytes = 0
  let count = 0
  for (const p of all) {
    count++
    const size = projectBytes(p)
    bytes += size
    if (p.id !== keep && (count > MAX_PROJECTS || bytes > MAX_TOTAL_BYTES)) {
      await deleteProject(p.id)
      count--
      bytes -= size
    }
  }
}

// ------------------------------------------------------------------ audio blobs
// Clip files live in the same FILES store as the project files, under keys `a:<projectId>:<ownerClipId>` (project files use
// the bare project id, so the two never meet). Clips that share one file (split / duplicate) store it once, under the
// id of the first of them; the project record maps every clip id to its owner (`audioFiles`).

/** Storage footprint of a project: its file plus its audio blobs. */
export function projectBytes(p: Pick<Project, 'fileSize' | 'audioBytes' | 'setBytes'>): number {
  return p.fileSize + (p.audioBytes ?? 0) + (p.setBytes ?? 0)
}

export function audioKey(projectId: string, owner: string): string {
  return `a:${projectId}:${owner}`
}
/** All audio keys of one project. */
export function audioKeyRange(projectId: string): IDBKeyRange {
  return IDBKeyRange.bound(`a:${projectId}:`, `a:${projectId}:\uffff`)
}

/**
 * Which blobs to store for these clips: `owners` maps each clip id (that has a file) to the clip id owning its blob
 * (the first clip using that very Blob object); `blobs` holds each distinct blob once, by owner id; `bytes` is their total size.
 */
export function planAudioFiles(clipIds: readonly string[], files: ReadonlyMap<string, Blob>): { owners: Record<string, string>; blobs: Map<string, Blob>; bytes: number } {
  const owners: Record<string, string> = {}
  const blobs = new Map<string, Blob>()
  const seen = new Map<Blob, string>()
  let bytes = 0
  for (const id of clipIds) {
    const blob = files.get(id)
    if (!blob) continue
    let owner = seen.get(blob)
    if (!owner) {
      owner = id
      seen.set(blob, id)
      blobs.set(id, blob)
      bytes += blob.size
    }
    owners[id] = owner
  }
  return { owners, blobs, bytes }
}

/** True when a spec is just the defaults, so a record needs no audio field. */
function isDefaultAudio(a: AudioSpec): boolean {
  return JSON.stringify(a) === JSON.stringify(defaultAudioSpec())
}

/**
 * Stores the audio of a project: the spec and the clip files (only the files that are not stored yet are written,
 * files no clip uses any more are deleted). A project that does not exist (any more) is left alone.
 */
export async function saveProjectAudio(id: string, spec: AudioSpec, files: ReadonlyMap<string, Blob>): Promise<void> {
  const clean = sanitizeAudioSpec(spec)
  const plan = planAudioFiles(clean.clips.map((c) => c.id), files)
  // A clip without a file cannot be restored; do not claim it.
  clean.clips = clean.clips.filter((c) => plan.owners[c.id])
  const db = await open()
  const tx = db.transaction([META, FILES], 'readwrite')
  const meta = tx.objectStore(META)
  const store = tx.objectStore(FILES)
  const current = revive(await ask(meta.get(id)))
  if (!current) {
    tx.abort()
    await done(tx).catch(() => {})
    return
  }
  const have = new Set((await ask(store.getAllKeys(audioKeyRange(id)))).map(String))
  const want = new Set<string>()
  for (const [owner, blob] of plan.blobs) {
    const key = audioKey(id, owner)
    want.add(key)
    if (!have.has(key)) store.put(blob, key)
  }
  for (const key of have) if (!want.has(key)) store.delete(key)
  const { audio: _a, audioFiles: _f, audioBytes: _b, ...rest } = current
  void _a
  void _f
  void _b
  const keep = !isDefaultAudio(clean)
  meta.put({ ...rest, ...(keep ? { audio: clean, audioFiles: plan.owners, audioBytes: plan.bytes } : {}) })
  await done(tx)
  await prune(id)
}

/**
 * The stored clip files of a project, by clip id (a clip whose blob is missing is absent). Clips that share a blob
 * get the very same Blob object back, so they stay shared when saved again.
 */
export async function loadProjectAudio(p: Project): Promise<Map<string, Blob>> {
  const out = new Map<string, Blob>()
  if (!p.audio || !p.audioFiles) return out
  const db = await open()
  const store = db.transaction(FILES).objectStore(FILES)
  const byOwner = new Map<string, Blob | null>()
  for (const c of p.audio.clips) {
    const owner = p.audioFiles[c.id]
    if (!owner) continue
    if (!byOwner.has(owner)) {
      const blob = await ask(store.get(audioKey(p.id, owner)))
      byOwner.set(owner, blob instanceof Blob ? blob : null)
    }
    const blob = byOwner.get(owner)
    if (blob) out.set(c.id, blob)
  }
  return out
}

// ------------------------------------------------------------------ sequence clip files
// A sequence project (edit.seq) keeps every clip's file under `c:<projectId>:<clipId>` in the FILES store and has no file
// under the bare project id. A project that goes back to one clip gets its file back under the project id (demotion).

export function clipKey(projectId: string, clipId: string): string {
  return `c:${projectId}:${clipId}`
}
export function clipKeyRange(projectId: string): IDBKeyRange {
  return IDBKeyRange.bound(`c:${projectId}:`, `c:${projectId}:\uffff`)
}

/**
 * Stores the clip list of a sequence project with its clip files (files not stored yet are written, files no clip uses
 * any more are deleted). Clips without a file, or larger than MAX_PROJECT_FILE, are left out of the saved list: they live on
 * in the session only; their ids come back in `skipped` so the caller can say so once. With `spec` null the project is a
 * single file again: `main` is stored under the project id and the clip files go. Nothing is changed for an unknown project
 * or when no clip can be stored.
 */
export async function saveProjectSequence(id: string, spec: SequenceSpec | null, files: ReadonlyMap<string, Blob>, main: File | null): Promise<{ skipped: string[] }> {
  const db = await open()
  const tx = db.transaction([META, FILES], 'readwrite')
  const meta = tx.objectStore(META)
  const store = tx.objectStore(FILES)
  const current = revive(await ask(meta.get(id)))
  const abort = async (skipped: string[] = []) => {
    tx.abort()
    await done(tx).catch(() => {})
    return { skipped }
  }
  if (!current) return abort()
  const have = new Set((await ask(store.getAllKeys(clipKeyRange(id)))).map(String))
  if (spec) {
    const keep = spec.clips.filter((c) => {
      const b = files.get(c.id)
      return !!b && b.size <= MAX_PROJECT_FILE
    })
    const skipped = spec.clips.filter((c) => !keep.includes(c)).map((c) => c.id)
    if (keep.length === 0) return abort(skipped)
    const want = new Set<string>()
    let bytes = 0
    for (const c of keep) {
      const key = clipKey(id, c.id)
      const blob = files.get(c.id)!
      want.add(key)
      bytes += blob.size
      if (!have.has(key)) store.put(blob, key)
    }
    for (const key of have) if (!want.has(key)) store.delete(key)
    store.delete(id) // the file under the bare project id: the clips hold it now
    const edit = current.edit ? cloneEdit(current.edit) : defaultEdit()
    edit.seq = { clips: keep.slice(0, MAX_SEQ_CLIPS) }
    edit.trim = null
    edit.length = null
    const first = keep[0]!.name
    meta.put({ ...withoutEdit(current), name: keep.length > 1 ? `${first} +${keep.length - 1}` : first, kind: 'video', fileKey: `seq|${id}`, fileSize: bytes, ...editField(edit) })
    await done(tx)
    await prune(id)
    return { skipped }
  }
  if (!current.edit?.seq && have.size === 0) return abort()
  if (!main) return abort()
  store.put(main, id)
  for (const key of have) store.delete(key)
  const edit = current.edit ? cloneEdit(current.edit) : defaultEdit()
  edit.seq = null
  meta.put({ ...withoutEdit(current), name: main.name || 'Untitled', kind: mediaKind(main) ?? 'image', fileType: main.type, fileSize: main.size, fileKey: fileKeyOf(main), ...editField(edit) })
  await done(tx)
  return { skipped: [] }
}

/**
 * Turns a saved picture into an image set: its other pictures are stored under the clip key range (so deleteProject drops
 * them too) and the record no longer matches its first file (opening that file alone makes a project of its own).
 */
export async function saveProjectSet(id: string, rest: readonly File[]): Promise<void> {
  const db = await open()
  const tx = db.transaction([META, FILES], 'readwrite')
  const meta = tx.objectStore(META)
  const store = tx.objectStore(FILES)
  const current = revive(await ask(meta.get(id)))
  if (!current) {
    tx.abort()
    await done(tx).catch(() => {})
    return
  }
  const keep = rest.filter((f) => f.size <= MAX_PROJECT_FILE)
  store.delete(clipKeyRange(id))
  keep.forEach((f, i) => store.put(f, clipKey(id, `set${i}`)))
  meta.put({ ...current, fileKey: `set|${id}`, set: keep.map((f) => f.name || 'Untitled'), setBytes: keep.reduce((n, f) => n + f.size, 0) })
  await done(tx)
  await prune(id)
}

/** The other pictures of an image set, in order (a picture whose blob is gone is left out). */
export async function loadProjectSet(p: Project): Promise<File[]> {
  if (!p.set?.length) return []
  const db = await open()
  const store = db.transaction(FILES).objectStore(FILES)
  const out: File[] = []
  for (const [i, name] of p.set.entries()) {
    const blob = await ask(store.get(clipKey(p.id, `set${i}`)))
    if (blob instanceof Blob) out.push(new File([blob], name, { type: blob.type }))
  }
  return out
}

/** The stored clip files of a sequence project, by clip id (a clip whose file is gone is absent). */
export async function loadProjectClips(p: Project): Promise<Map<string, Blob>> {
  const out = new Map<string, Blob>()
  const clips = p.edit?.seq?.clips
  if (!clips) return out
  const db = await open()
  const store = db.transaction(FILES).objectStore(FILES)
  for (const c of clips) {
    const blob = await ask(store.get(clipKey(p.id, c.id)))
    if (blob instanceof Blob) out.set(c.id, blob)
  }
  return out
}

/** Asks the browser not to evict this site's data when the disk runs low. Best effort. */
export function requestPersistence(): void {
  try {
    void navigator.storage?.persist?.().catch(() => {})
  } catch {
    /* not supported */
  }
}

/** A small picture of a canvas for the project list. */
export function thumbnailOf(canvas: HTMLCanvasElement, width = 360): Promise<Blob | null> {
  return new Promise((resolve) => {
    if (!canvas.width || !canvas.height) return resolve(null)
    const k = Math.min(1, width / canvas.width)
    const small = document.createElement('canvas')
    small.width = Math.max(1, Math.round(canvas.width * k))
    small.height = Math.max(1, Math.round(canvas.height * k))
    const ctx = small.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(canvas, 0, 0, small.width, small.height)
    small.toBlob((b) => resolve(b), 'image/webp', 0.8)
  })
}
