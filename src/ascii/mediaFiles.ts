// Which dropped or picked files the app can open, and the ones that go straight into a sequence.
import { MAX_SEQ_CLIPS } from './sequenceTimeline'

export type MediaFileKind = 'image' | 'gif' | 'video'
const VIDEO_EXT = /\.(mp4|m4v|webm|mov|ogv|mkv)$/i
const IMAGE_EXT = /\.(png|jpe?g|webp|avif|gif|bmp)$/i

export const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')

/** What the app can open this file as; null for anything else (sound included). */
export function mediaKind(f: Pick<File, 'name' | 'type'>): MediaFileKind | null {
  const t = f.type
  if (t.startsWith('video/') || (!t && VIDEO_EXT.test(f.name))) return 'video'
  if (t === 'image/gif' || (!t && /\.gif$/i.test(f.name))) return 'gif'
  if (t.startsWith('image/') || IMAGE_EXT.test(f.name)) return 'image'
  return null
}

export interface MediaSelection {
  files: File[]
  /** Files that are not pictures or videos. */
  skipped: number
  /** Files left out because of the limit. */
  over: number
}

/** The openable files in the given order, at most `max` (a sequence's clip limit). */
export function selectMediaFiles(all: readonly File[], max = MAX_SEQ_CLIPS): MediaSelection {
  const ok = all.filter((f) => mediaKind(f) !== null)
  return { files: ok.slice(0, max), skipped: all.length - ok.length, over: Math.max(0, ok.length - max) }
}
