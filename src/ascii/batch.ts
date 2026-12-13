import { zipBlob } from './zip'

export const MAX_BATCH = 200

/** `a.png` for `a.jpg`, `a.tar.png` for `a.tar.gz`; repeats become `a (2).png`, `a (3).png`. */
export function batchNames(sources: string[]): string[] {
  const seen = new Set<string>()
  return sources.map((src) => {
    const dot = src.lastIndexOf('.')
    const stem = (dot > 0 ? src.slice(0, dot) : src) || 'picture'
    let name = `${stem}.png`
    for (let n = 2; seen.has(name.toLowerCase()); n++) name = `${stem} (${n}).png`
    seen.add(name.toLowerCase())
    return name
  })
}

/** Renders the files one after another (each render is heavy) into one zip; files whose render throws are listed in `failed`. */
export async function batchConvert(files: File[], render: (file: File) => Promise<Blob>, onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<{ zip: Blob; done: number; failed: string[] }> {
  const list = files.slice(0, MAX_BATCH)
  const names = batchNames(list.map((f) => f.name))
  const entries: { name: string; data: Blob }[] = []
  const failed: string[] = []
  for (let i = 0; i < list.length; i++) {
    if (signal?.aborted) throw new Error('Cancelled.')
    onProgress?.(i, list.length)
    try {
      entries.push({ name: names[i], data: await render(list[i]) })
    } catch {
      failed.push(list[i].name)
    }
  }
  if (signal?.aborted) throw new Error('Cancelled.')
  onProgress?.(list.length, list.length)
  return { zip: entries.length ? await zipBlob(entries) : new Blob(), done: entries.length, failed }
}
