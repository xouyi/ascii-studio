import { toast } from '@xouyi/elfui'
import { baseName, downloadBlob, ExportAbort, exportPng } from '../ascii/export'
import { batchConvert, MAX_BATCH } from '../ascii/batch'
import { loadSource } from '../ascii/source'
import type { Settings } from '../ascii/settings'
import { cancelExport, run, scale, signal, watermark } from './useExport'
import { activePreset } from './useFrame'

/** Converts still pictures with the given look (same scale, size preset and watermark as the PNG export) into one zip download. */
export async function runBatch(picked: File[], look: Settings, mark: boolean) {
  if (!picked.length) return
  if (picked.length > MAX_BATCH) toast.info(`Only the first ${MAX_BATCH} pictures are converted.`)
  const files = picked.slice(0, MAX_BATCH)
  const id = 'batch'
  const cancel = { label: 'Cancel', altText: 'Cancel the conversion', onClick: cancelExport }
  const res = await run('png', async () => {
    toast(`Converting 0 of ${files.length}…`, { id, duration: 0, action: cancel })
    const render = async (file: File) => {
      const src = await loadSource(file)
      try {
        return await exportPng(src, { ...look }, Number(scale.value), activePreset.value, mark && watermark.value)
      } finally {
        src.dispose()
      }
    }
    try {
      return await batchConvert(files, render, (d, n) => toast.update(id, { message: `Converting ${Math.min(d + 1, n)} of ${n}…` }), signal())
    } catch (e) {
      throw signal()?.aborted ? new ExportAbort() : e // run() then says "Export cancelled."
    } finally {
      toast.dismiss(id)
    }
  }, 'Could not convert the pictures.')
  if (!res) return
  if (!res.done) return void toast.error('No picture could be converted.')
  downloadBlob(res.zip, `${baseName()}.zip`)
  toast.success(`Converted ${res.done} ${res.done === 1 ? 'picture' : 'pictures'}.`, res.failed.length ? { description: `${res.failed.length} could not be read.` } : undefined)
}
