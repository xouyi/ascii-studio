// Files dropped on the landing page, handed to the app page: the landing stores them here and opens /app/?open=handoff,
// the app takes them out again. Both pages share the origin, so IndexedDB carries the File objects. Framework-free and
// dependency-free, so the landing bundle stays small.

const DB = 'ascii-studio.handoff'
const STORE = 'files'
const KEY = 'pending'
/** A handoff older than this was never picked up (the tab was closed on the way) and is dropped. */
const MAX_AGE_MS = 60_000

/** The query value the app looks for: /app/?open=handoff */
export const HANDOFF_PARAM = 'handoff'

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function run<T>(db: IDBDatabase, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T> | null): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    const req = work(tx.objectStore(STORE))
    tx.oncomplete = () => resolve(req ? req.result : undefined)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

/** Stores the files for the app page. Rejects when the browser has no usable IndexedDB (private windows of some browsers). */
export async function putHandoff(files: File[]): Promise<void> {
  const db = await open()
  try {
    await run(db, 'readwrite', (s) => s.put({ at: Date.now(), files }, KEY))
  } finally {
    db.close()
  }
}

/** The stored files, removed from the store. Empty when there are none, they are stale, or storage is not available. */
export async function takeHandoff(): Promise<File[]> {
  try {
    const db = await open()
    try {
      const hit = (await run(db, 'readonly', (s) => s.get(KEY))) as { at?: number; files?: unknown } | undefined
      await run(db, 'readwrite', (s) => s.delete(KEY))
      if (!hit || typeof hit.at !== 'number' || Date.now() - hit.at > MAX_AGE_MS || !Array.isArray(hit.files)) return []
      return hit.files.filter((f): f is File => f instanceof File)
    } finally {
      db.close()
    }
  } catch {
    return []
  }
}
