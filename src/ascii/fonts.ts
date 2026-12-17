// The person's own fonts: stored in IndexedDB (readable from workers too) and loaded into the current scope with the FontFace API.

export const MAX_FONTS = 12
export const MAX_FONT_BYTES = 5 * 1024 * 1024
export const FONT_EXTENSIONS = ['ttf', 'otf', 'woff', 'woff2']

export interface UserFont {
  id: string
  label: string
  added: number
}

const ID_RE = /^uf_[0-9a-f]{12}$/
const DB_NAME = 'ascii-studio.fonts'
const STORE = 'fonts'

export const isUserFontId = (id: unknown): id is string => typeof id === 'string' && ID_RE.test(id)

/** File name without extension, control characters and runs of spaces removed, at most 40 characters. */
export function cleanFontLabel(fileName: string): string {
  const base = fileName.replace(/\.[^.]*$/, '').replace(/[\u0000-\u001f\u007f<>"'`\\]/g, ' ').replace(/\s+/g, ' ').trim()
  return Array.from(base).slice(0, 40).join('').trim() || 'Custom font'
}

export function newFontId(): string {
  const b = crypto.getRandomValues(new Uint8Array(6))
  return `uf_${Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')}`
}

/** CSS family for a user font id: only a validated id goes into the name, then the fallback stack. */
export function userFontFamily(id: string, fallback: string): string {
  return `"ascii-${id}", ${fallback}`
}

/** The user font id a family string from userFontFamily names, if any. */
export function fontIdOfFamily(family: string): string | null {
  const m = /^"ascii-(uf_[0-9a-f]{12})"/.exec(family)
  return m ? m[1]! : null
}

let db: Promise<IDBDatabase> | null = null
function open(): Promise<IDBDatabase> {
  db ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => {
      db = null
      reject(req.error)
    }
  })
  return db
}

function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then((d) => new Promise<T>((resolve, reject) => {
    const req = f(d.transaction(STORE, mode).objectStore(STORE))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  }))
}

interface Rec extends UserFont {
  blob: Blob
}

const labels = new Map<string, string>()
export const fontLabel = (id: string) => labels.get(id) ?? 'Custom font'

/** All stored fonts, oldest first (without their bytes). */
export async function listFonts(): Promise<UserFont[]> {
  const d = await open()
  const out = await new Promise<UserFont[]>((resolve, reject) => {
    const res: UserFont[] = []
    const req = d.transaction(STORE).objectStore(STORE).openCursor()
    req.onsuccess = () => {
      const c = req.result
      if (!c) return resolve(res)
      const r = c.value as Rec
      res.push({ id: r.id, label: r.label, added: r.added })
      c.continue()
    }
    req.onerror = () => reject(req.error)
  })
  out.sort((a, b) => a.added - b.added)
  for (const f of out) labels.set(f.id, f.label)
  return out
}

export async function fontBytes(id: string): Promise<ArrayBuffer> {
  const rec = (await run('readonly', (s) => s.get(id))) as Rec | undefined
  if (!rec) throw new Error('This font is no longer stored.')
  return rec.blob.arrayBuffer()
}

const fontSet = (): FontFaceSet | undefined => globalThis.document?.fonts ?? (globalThis as { fonts?: FontFaceSet }).fonts

const loads = new Map<string, Promise<void>>()
const faces = new Map<string, FontFace>()
const ready = new Set<string>()

/** True once the font can be measured and drawn in this scope. */
export const isFontReady = (id: string) => ready.has(id)
/** True for a user font nobody has asked this scope to load yet. */
export const fontNeedsLoad = (id: string) => isUserFontId(id) && !loads.has(id)

/** Loads the font into this scope (page or worker). Idempotent; a failure is remembered, so it is not retried on every frame. */
export function ensureFont(id: string): Promise<void> {
  let p = loads.get(id)
  if (!p) {
    p = (async () => {
      if (!isUserFontId(id)) throw new Error('Not a user font.')
      const set = fontSet()
      if (!set) throw new Error('This browser cannot load custom fonts here.')
      const face = new FontFace(`ascii-${id}`, await fontBytes(id))
      await face.load()
      set.add(face)
      faces.set(id, face)
      ready.add(id)
    })()
    loads.set(id, p)
  }
  return p
}

/** For a worker: waits for the user font a family string names (no-op for built-in fonts). */
export async function ensureFamily(family: string): Promise<void> {
  const id = fontIdOfFamily(family)
  if (id) await ensureFont(id)
}

/** Checks the file, stores it and loads it on the page. Throws an Error whose message is for the person. */
export async function addFont(file: File): Promise<UserFont> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  if (!FONT_EXTENSIONS.includes(ext)) throw new Error('This file is not a usable font.')
  if (file.size > MAX_FONT_BYTES) throw new Error('Fonts can be at most 5 MB.')
  if ((await listFonts()).length >= MAX_FONTS) throw new Error('Up to 12 fonts.')
  const buf = await file.arrayBuffer()
  try {
    await new FontFace('ascii-probe', buf).load()
  } catch {
    throw new Error('This file is not a usable font.')
  }
  const font: UserFont = { id: newFontId(), label: cleanFontLabel(file.name), added: Date.now() }
  await run('readwrite', (s) => s.put({ ...font, blob: new Blob([buf]) } satisfies Rec))
  labels.set(font.id, font.label)
  await ensureFont(font.id).catch(() => {})
  return font
}

export async function removeFont(id: string): Promise<void> {
  await run('readwrite', (s) => s.delete(id))
  const face = faces.get(id)
  if (face) fontSet()?.delete(face)
  faces.delete(id)
  loads.delete(id)
  ready.delete(id)
  labels.delete(id)
}
