import { computed, ref, watch } from 'vue'
import { toast } from '@xouyi/elfui'
import { baseName, canExportAudio, canExportVideo, canShareFile, copyImage, copyText, DEFAULT_VIDEO_QUALITY, downloadBlob, ExportAbort, exportGif, exportPng, exportText, fileOf, isVideoQuality, recordTransparentVideo, recordVideo, shareFile, type VideoQuality } from '../ascii/export'
import { ansiOf, exportAnsi, buildShell, mapTimeline } from '../ascii/exportAnsi'
import { exportHtml, exportSvg, type MarkupInput } from '../ascii/exportMarkup'
import { buildPlayerHtml, frameHtml } from '../ascii/exportPlayer'
import { quickExportKind } from '../ascii/quickExportPlan'
import type { Settings } from '../ascii/settings'
import type { FrameSource } from '../ascii/source'
import { whenSoundReady } from './useSequence'
import { MAX_MIX_SECONDS } from '../ascii/audio'
import { viewPcm } from '../ascii/audio/mix'
import { MIN_LOOP, RangeSource, type TimeRange } from '../ascii/loopRange'
import { captureSettingsAt, currentMix, effectiveSettings, ensureAnalysis, hasAudio, loopRange, timeVarying, timelineDuration } from './useAudioTimeline'
import { activePreset } from './useFrame'
import { qrActive } from './useQr'

// Export state shared by the Export tab and the keyboard shortcuts, so both respect "one export at a time".

const SCALE_KEY = 'ascii-studio:export-scale'
const AUDIO_KEY = 'ascii-studio:export-audio'
export const SCALE_OPTIONS = [
  { value: '1', label: '1x' },
  { value: '2', label: '2x' },
  { value: '3', label: '3x' },
  { value: '4', label: '4x' },
]

function loadScale(): string {
  try {
    const v = localStorage.getItem(SCALE_KEY)
    if (v && SCALE_OPTIONS.some((o) => o.value === v)) return v
  } catch {
    /* storage may be unavailable */
  }
  return '2'
}

export type ExportKind = 'png' | 'txt' | 'html' | 'svg' | 'copyhtml' | 'copy' | 'image' | 'video' | 'webm' | 'gif' | 'ans' | 'sh' | 'player'

export const scale = ref(loadScale())
export const busy = ref<ExportKind | null>(null)
export const progress = ref(0)
/** Estimated seconds until the running video / GIF export is done; null while there is too little to go by. */
export const remaining = ref<number | null>(null)
/** "~12 s left" / "~1:20 left", or '' when there is no estimate. */
export const remainingText = computed(() => {
  const r = remaining.value
  if (r === null) return ''
  const s = Math.max(1, Math.round(r))
  return s < 60 ? `~${s} s left` : `~${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} left`
})
// The estimate follows the pace since the clock started. Progress that jumps back (the export is redone another way)
// restarts the clock, and the shown value changes at most twice a second so it does not flicker.
let etaT0 = 0
let etaP0 = 0
let etaShown = 0
function restartEta(p: number) {
  etaT0 = performance.now()
  etaP0 = p
  etaShown = 0
  remaining.value = null
}
watch(busy, () => restartEta(0))
watch(progress, (p, prev) => {
  if (!busy.value) return
  if (p < prev) return restartEta(p)
  const now = performance.now()
  const done = p - etaP0
  if (done < 0.03 || now - etaT0 < 1500 || now - etaShown < 500) return
  etaShown = now
  remaining.value = p >= 1 ? null : ((now - etaT0) / 1000) * ((1 - p) / done)
})
let abort: AbortController | null = null

watch(scale, (v) => {
  try {
    localStorage.setItem(SCALE_KEY, v)
  } catch {
    /* storage may be unavailable */
  }
})

export const signal = () => abort?.signal
export const cancelExport = () => abort?.abort()

function fail(e: unknown, fallback: string) {
  if (e instanceof ExportAbort) {
    toast.info('Export cancelled.')
    return
  }
  toast.error(fallback, { description: e instanceof Error ? e.message : undefined })
}

export async function run<T>(kind: ExportKind, job: () => Promise<T>, errorText: string): Promise<T | undefined> {
  if (busy.value) return undefined
  busy.value = kind
  progress.value = 0
  abort = new AbortController()
  try {
    return await job()
  } catch (e) {
    fail(e, errorText)
    return undefined
  } finally {
    busy.value = null
    abort = null
  }
}

/** Toast options with a Share button when the browser can share this file (a share needs a fresh tap, so not right after a long export). */
export function shareOpts(file: File) {
  if (!canShareFile(file)) return undefined
  const onClick = () => shareFile(file).catch(() => void toast.error('Could not share the file.'))
  return { duration: 15_000, action: { label: 'Share', altText: `Share ${file.name}`, onClick } }
}

/** Downloads the blob as `name` and shows the success toast, with Share when possible. */
export function saveBlob(blob: Blob, name: string, message: string): File {
  const file = fileOf(blob, name)
  downloadBlob(file, name)
  toast.success(message, shareOpts(file))
  return file
}

/** `opts.name` replaces the file name, `opts.share` skips the download and `opts.quiet` skips the success toast (the caller reports). Resolves the saved file, or undefined when nothing was saved. */
export async function downloadPng(src: FrameSource, s: Settings, opts: { name?: string; quiet?: boolean; share?: boolean } = {}): Promise<File | undefined> {
  s = effectiveSettings(s, src.time) // what is on screen at the current time
  const blob = await run('png', () => exportPng(src, s, Number(scale.value), activePreset.value, markOn()), 'Could not create the PNG.')
  if (!blob) return undefined
  const name = opts.name ?? `${baseName()}.png`
  if (opts.share) return fileOf(blob, name) // the caller shares it instead of saving
  if (!opts.quiet) return saveBlob(blob, name, 'PNG downloaded.')
  const file = fileOf(blob, name)
  downloadBlob(file, name)
  return file
}

export async function downloadText(src: FrameSource, s: Settings) {
  s = effectiveSettings(s, src.time) // what is on screen at the current time
  const text = await run('txt', async () => exportText(src, s), 'Could not create the text.')
  if (text !== undefined) {
    downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), `${baseName()}.txt`)
    toast.success('Text file downloaded.')
  }
}

export async function downloadHtml(src: FrameSource, s: Settings) {
  s = effectiveSettings(s, src.time) // what is on screen at the current time
  const html = await run('html', async () => exportHtml(src, s), 'Could not create the HTML.')
  if (html !== undefined) {
    downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), `${baseName()}.html`)
    toast.success('HTML file downloaded.')
  }
}

export async function downloadSvg(src: FrameSource, s: Settings) {
  s = effectiveSettings(s, src.time) // what is on screen at the current time
  const svg = await run('svg', async () => exportSvg(src, s), 'Could not create the SVG.')
  if (svg !== undefined) {
    downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), `${baseName()}.svg`)
    toast.success('SVG file downloaded.')
  }
}

export async function copyHtml(src: FrameSource, s: Settings) {
  s = effectiveSettings(s, src.time) // what is on screen at the current time
  await run('copyhtml', async () => {
    await copyText(exportHtml(src, s))
    toast.success('HTML copied to the clipboard.')
  }, 'Could not copy the HTML.')
}

export async function copyAscii(src: FrameSource, s: Settings) {
  s = effectiveSettings(s, src.time) // what is on screen at the current time
  await run('copy', async () => {
    await copyText(exportText(src, s))
    toast.success('Text copied to the clipboard.')
  }, 'Could not copy the text.')
}

export async function copyPicture(src: FrameSource, s: Settings) {
  s = effectiveSettings(s, src.time) // what is on screen at the current time
  await run('image', async () => {
    await copyImage(exportPng(src, s, Number(scale.value), activePreset.value, markOn()))
    toast.success('Image copied to the clipboard.')
  }, 'Could not copy the image.')
}

/** Whether video exports carry the sound (the mix of the video's own sound and the added clips). Remembered between visits. */
export const includeAudio = ref(loadAudio())
function loadAudio(): boolean {
  try {
    return localStorage.getItem(AUDIO_KEY) !== '0'
  } catch {
    return true
  }
}
watch(includeAudio, (v) => {
  try {
    localStorage.setItem(AUDIO_KEY, v ? '1' : '0')
  } catch {
    /* storage may be unavailable */
  }
})

const WATERMARK_KEY = 'ascii-studio:export-watermark'
/** Whether PNG, copied image, GIF and MP4 exports carry the "made with" credit in the corner. On by default; remembered between visits. */
export const watermark = ref(loadWatermark())
/** What exports use: the credit sits in the quiet zone of a QR code, which scanners need empty, so a code never carries it. */
const markOn = () => watermark.value && !qrActive.value
function loadWatermark(): boolean {
  try {
    return localStorage.getItem(WATERMARK_KEY) !== '0'
  } catch {
    return true
  }
}
watch(watermark, (v) => {
  try {
    localStorage.setItem(WATERMARK_KEY, v ? '1' : '0')
  } catch {
    /* storage may be unavailable */
  }
})

const QUALITY_KEY = 'ascii-studio:export-quality'
/** Bitrate tier of video exports. Remembered between visits. */
export const videoQuality = ref<VideoQuality>(loadQuality())
function loadQuality(): VideoQuality {
  try {
    const v = localStorage.getItem(QUALITY_KEY)
    if (isVideoQuality(v)) return v
  } catch {
    /* storage may be unavailable */
  }
  return DEFAULT_VIDEO_QUALITY
}
watch(videoQuality, (v) => {
  try {
    localStorage.setItem(QUALITY_KEY, v)
  } catch {
    /* storage may be unavailable */
  }
})

// ---- Video and GIF of the open project (the Export tab and the header menu share these).


/** "Loop range only" in the Export tab: video and GIF cover just the loop range. Not remembered. */
export const rangeOnly = ref(false)
/** The part of the timeline to export, or null for all of it. */
function exportRange(src: FrameSource): TimeRange | null {
  const r = rangeOnly.value ? loopRange.value : null
  if (!r) return null
  const end = src.duration > 0 ? Math.min(r.end, src.duration) : r.end
  return end - r.start >= MIN_LOOP - 1e-9 ? { start: r.start, end } : null
}

/**
 * Everything the export needs from the audio state, frozen in one tick: waits for the analysis when Audio FX are on
 * (an export is never silently unmodulated), then takes the mix and the look-over-time function together.
 * With a `range` both start at its start (the source passed to the exporter is a RangeSource, whose time 0 is there).
 */
async function freeze(s: Settings, withSound: boolean, range: TimeRange | null) {
  // The video's own sound may still be decoding (a sequence builds one from all its clips); the mix must have it.
  await whenSoundReady()
  if (!(await ensureAnalysis())) throw new Error('The sound analysis for Audio FX did not finish. Try again.')
  const full = withSound ? currentMix() : null
  const at = timeVarying() ? captureSettingsAt(s) : undefined
  return {
    mix: range && full ? viewPcm(full, range.start, range.end) : full,
    settingsAt: range && at ? (t: number) => at(t + range.start) : at,
  }
}

/** Saves the clip as MP4 (with the project's sound when it has some and "Include sound" is on) at the current frame's size. */
export async function saveVideoNow(src: FrameSource, s: Settings, share = false): Promise<File | undefined> {
  await whenSoundReady() // hasAudio below must know the video's sound
  const wantAudio = canExportAudio() && hasAudio.value && includeAudio.value
  if (wantAudio && timelineDuration.value > MAX_MIX_SECONDS) toast.info('Sound is exported for the first 15 minutes only.')
  const frame = activePreset.value
  const range = exportRange(src)
  const res = await run('video', async () => {
    const { mix, settingsAt } = await freeze(s, wantAudio, range)
    return recordVideo(range ? new RangeSource(src, range.start, range.end) : src, s, Number(scale.value), {
      onProgress: (p) => (progress.value = p),
      signal: signal(),
      audio: !!mix,
      mix,
      settingsAt,
      quality: videoQuality.value,
      frame,
      watermark: markOn(),
    })
  }, 'Could not record the video.')
  if (!res) return undefined
  const name = `${baseName()}.${res.ext}`
  const file = share ? fileOf(res.blob, name) : saveBlob(res.blob, name, `Video downloaded (${res.ext.toUpperCase()}${res.audio ? ', with sound' : ''}).`)
  if (wantAudio && !res.audio) toast.info('No sound was added: this browser could not encode the audio.')
  for (const n of res.notes) toast.info(n)
  return file
}

/** Plays the clip once in real time into a WebM that keeps the transparent background (silent). */
export async function saveTransparentVideoNow(src: FrameSource, s: Settings) {
  const frame = activePreset.value
  const range = exportRange(src)
  const res = await run('webm', async () => {
    const { settingsAt } = await freeze(s, false, range)
    return recordTransparentVideo(range ? new RangeSource(src, range.start, range.end) : src, s, Number(scale.value), {
      onProgress: (p) => (progress.value = p),
      signal: signal(),
      settingsAt,
      frame,
      watermark: markOn(),
    })
  }, 'Could not record the video.')
  if (res) {
    saveBlob(res.blob, `${baseName()}.webm`, 'Transparent video downloaded (WebM, no sound).')
  }
}

export async function saveGifNow(src: FrameSource, s: Settings, share = false): Promise<File | undefined> {
  const frame = activePreset.value
  const range = exportRange(src)
  const blob = await run('gif', async () => {
    const { settingsAt } = await freeze(s, false, range)
    return exportGif(range ? new RangeSource(src, range.start, range.end) : src, s, Number(scale.value), {
      onProgress: (p) => (progress.value = p),
      signal: signal(),
      settingsAt,
      frame,
      watermark: markOn(),
    })
  }, 'Could not create the GIF.')
  if (!blob) return undefined
  return share ? fileOf(blob, `${baseName()}.gif`) : saveBlob(blob, `${baseName()}.gif`, 'GIF downloaded.')
}

/** Whether this browser can share files at all (decided once on a tiny PNG); the Share buttons are hidden otherwise. */
export const canShare = canShareFile(new File([new Uint8Array(1)], 'a.png', { type: 'image/png' }))

/** The one-click export for the open file (the header's Export button), handed to the share sheet instead of downloaded. */
export async function shareNow(src: FrameSource, s: Settings) {
  const kind = quickExportKind({ live: !!src.live, animated: src.isAnimated, timeline: timelineDuration.value > 0, canVideo: canExportVideo() })
  const file = kind === 'video' ? await saveVideoNow(src, s, true) : kind === 'gif' ? await saveGifNow(src, s, true) : kind === 'png' ? await downloadPng(src, s, { share: true }) : undefined
  if (!file) return
  try {
    await shareFile(file)
  } catch (e) {
    // After a long export the tap that started it no longer counts: one more tap on the toast opens the sheet.
    if (e instanceof DOMException && e.name === 'NotAllowedError') toast.success('Ready to share.', shareOpts(file))
    else toast.error('Could not share the file.')
  }
}

// ---- Terminal output and animated HTML (text frames along the timeline).

export async function downloadAnsi(src: FrameSource, s: Settings) {
  s = effectiveSettings(s, src.time) // what is on screen at the current time
  const text = await run('ans', async () => exportAnsi(src, s), 'Could not create the ANSI file.')
  if (text !== undefined) {
    downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), `${baseName()}.ans`)
    toast.success('ANSI file downloaded.')
  }
}

/** Text frames of the clip (the loop range when "Loop range only" is on), exported with progress and cancel. */
async function textFrames<T>(kind: ExportKind, src: FrameSource, s: Settings, fn: (m: MarkupInput) => T, errorText: string) {
  const range = exportRange(src)
  const res = await run(kind, async () => {
    const { settingsAt } = await freeze(s, false, range)
    return mapTimeline(range ? new RangeSource(src, range.start, range.end) : src, s, { onProgress: (p) => (progress.value = p), signal: signal(), settingsAt }, fn)
  }, errorText)
  if (res?.cut) toast.info('The export uses the first 30 s.')
  return res
}

export async function saveShellNow(src: FrameSource, s: Settings) {
  const res = await textFrames('sh', src, s, ansiOf, 'Could not create the script.')
  if (res) {
    downloadBlob(new Blob([buildShell(res.items, res.delays, src.name)], { type: 'text/x-shellscript;charset=utf-8' }), `${baseName()}.sh`)
    toast.success('Script downloaded. Run it with sh in a terminal.')
  }
}

export async function savePlayerNow(src: FrameSource, s: Settings) {
  let shell: MarkupInput | undefined
  const res = await textFrames('player', src, s, (m) => ((shell ??= m), frameHtml(m)), 'Could not create the HTML.')
  if (!res || !shell) return
  if (shell.frame.cols > 160) toast.info('More than 160 columns make a very large file.')
  const blob = new Blob([buildPlayerHtml(res.items.map((html, i) => ({ html, delay: res.delays[i]! })), shell)], { type: 'text/html;charset=utf-8' })
  downloadBlob(blob, `${baseName()}.html`)
  toast.success(`Animated HTML downloaded (${blob.size >= 1e6 ? `${(blob.size / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(blob.size / 1e3))} KB`}).`)
}
