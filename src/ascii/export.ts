// Export helpers: PNG, TXT, clipboard, WebM/MP4 recording and GIF encoding.

import { Converter, rowsFor, type AsciiFrame } from './convert'
import type { Pcm } from './audio/types'
import { AsciiPipeline, buildOptions } from './pipeline'
import { finishAnimated, stampFinishTime } from './finish'
import { frameToText, layoutFor, maxScaleFor, measureCharAspect, Renderer, type RenderOptions } from './render'
import { getFont, type Settings } from './settings'
import type { FrameReader, FrameScan, FrameSource } from './source'
import { BT709_TAG, rgbaToI420 } from './yuv'
import { drawWatermark, makeWatermark, type WatermarkPatch } from './watermark'
import { presetGifSize, presetVideoSize, type SizePreset } from './frames'

export class ExportAbort extends Error {
  constructor() {
    super('Cancelled.')
  }
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

const SHARE_MIME: Record<string, string> = { png: 'image/png', gif: 'image/gif', mp4: 'video/mp4', webm: 'video/webm' }

/** The blob as a File whose name and MIME type follow the extension (the share sheet needs both). */
export function fileOf(blob: Blob, name: string): File {
  return new File([blob], name, { type: SHARE_MIME[name.split('.').pop() ?? ''] ?? blob.type })
}

export function canShareFile(file: File): boolean {
  try {
    return typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })
  } catch {
    return false
  }
}

/** Opens the system share sheet. Closing it is not an error. */
export async function shareFile(file: File): Promise<void> {
  try {
    await navigator.share({ files: [file], title: file.name })
  } catch (e) {
    if (!(e instanceof DOMException && e.name === 'AbortError')) throw e
  }
}

/** File name without extension for a saved export: "ascii-" and a random six-digit number. */
export function baseName(): string {
  return `ascii-${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}`
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The canvas could not be exported.'))), type)
  })
}

const sizeCache = new Map<string, { width: number; height: number; scale: number }>()

/**
 * Canvas size in device pixels that an export at `scale` would produce. Only font metrics matter,
 * so no pipeline or canvas is built, and the result is remembered for the inputs that decide it.
 * With a size preset (`frame`, see frames.ts) the size is exactly the preset's pixels whatever `scale` is, and `scale` of the
 * result is the render scale whose cell grid is at least that wide (so glyphs stay sharp); the picture is then resampled
 * to the exact size (a stretch of well under 1 %, from rounding to whole rows).
 */
export function exportSize(source: FrameSource, s: Settings, scale: number, frame: SizePreset | null = null): { width: number; height: number; scale: number } {
  if (!frame) return layoutSize(source, s, scale)
  return { width: frame.width, height: frame.height, scale: scaleForWidth(source, s, frame.width) }
}

/** The render scale whose natural canvas is `width` pixels wide, nudged up until it is at least that wide (unless the canvas cap stops it). */
function scaleForWidth(source: FrameSource, s: Settings, width: number): number {
  let k = width / layoutSize(source, s, 1).width
  k *= width / layoutSize(source, s, k).width
  let size = layoutSize(source, s, k)
  for (let i = 0; i < 4 && size.width < width; i++) {
    const next = layoutSize(source, s, size.scale * Math.max(1.002, width / size.width))
    if (next.scale <= size.scale) break
    size = next
  }
  return size.scale
}

/** Draws `from` stretched onto `out` at exactly `width` x `height`. */
function fitCanvas(out: HTMLCanvasElement, from: HTMLCanvasElement, width: number, height: number): HTMLCanvasElement {
  if (out.width !== width || out.height !== height) {
    out.width = width
    out.height = height
  }
  const ctx = out.getContext('2d', { willReadFrequently: true })!
  ctx.clearRect(0, 0, width, height)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(from, 0, 0, width, height)
  return out
}

function layoutSize(source: FrameSource, s: Settings, scale: number): { width: number; height: number; scale: number } {
  const key = `${source.width}x${source.height}|${scale}|${s.cols}|${s.fontId}|${s.fontSize}|${s.bold}`
  const hit = sizeCache.get(key)
  if (hit) return hit
  const font = getFont(s.fontId)
  const lo = { fontFamily: font.family, fontSize: s.fontSize, bold: s.bold }
  const rows = rowsFor(s.cols, source.width, source.height, measureCharAspect(font.family, s.bold))
  const grid = { cols: s.cols, rows }
  const k = Math.min(scale, maxScaleFor(grid, lo))
  const l = layoutFor(grid, lo, k)
  const size = { width: l.width, height: l.height, scale: k }
  if (sizeCache.size >= 64) sizeCache.clear()
  sizeCache.set(key, size)
  return size
}

/** Draws the credit onto a finished canvas at its final size. */
function stampWatermark(canvas: HTMLCanvasElement, s: Settings): void {
  drawWatermark(canvas.getContext('2d')!, makeWatermark(canvas.width, canvas.height, s.bgColor, s.transparentBg))
}

export async function exportPng(source: FrameSource, s: Settings, scale: number, frame: SizePreset | null = null, watermark = false): Promise<Blob> {
  const canvas = document.createElement('canvas')
  const pipe = new AsciiPipeline(canvas)
  const size = exportSize(source, s, scale, frame)
  const fit = document.createElement('canvas')
  try {
    // The frame on screen: a video's Finish overlays animate with its time, a still picture's are static.
    pipe.process(source, stampFinishTime(s, source.isAnimated ? source.time : 0), size.scale)
    let out = canvas
    if (frame && (canvas.width !== size.width || canvas.height !== size.height)) out = fitCanvas(fit, canvas, size.width, size.height)
    if (watermark) stampWatermark(out, s)
    return await canvasToBlob(out, 'image/png')
  } finally {
    pipe.dispose()
    fit.width = fit.height = 0
  }
}

/** Plain-text rendering of the current frame. */
export function exportText(source: FrameSource, s: Settings): string {
  // Same options as the picture, so edge characters and the full glyph list are included.
  const o = buildOptions(s)
  return frameToText(new Converter().convert(source, o.convert), o.render.ramp)
}

export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }
  const ta = document.createElement('textarea')
  ta.value = text
  ta.style.cssText = 'position:fixed;opacity:0'
  document.body.appendChild(ta)
  ta.select()
  const ok = document.execCommand('copy')
  ta.remove()
  if (!ok) throw new Error('Could not copy to the clipboard.')
}

/** Whether PNG images can be put on the clipboard in this browser. */
export function canCopyImage(): boolean {
  return typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard?.write === 'function'
}

/** Puts a PNG on the clipboard. The blob is passed as a promise so the user gesture survives the rendering. */
export async function copyImage(blob: Promise<Blob>): Promise<void> {
  if (!canCopyImage()) throw new Error('This browser cannot copy images.')
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
}

// ------------------------------------------------------------------ video

const VIDEO_MIMES: { mime: string; ext: string }[] = [
  { mime: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' },
  { mime: 'video/mp4', ext: 'mp4' },
  { mime: 'video/webm;codecs=vp9', ext: 'webm' },
  { mime: 'video/webm;codecs=vp8', ext: 'webm' },
  { mime: 'video/webm', ext: 'webm' },
]

export function pickVideoMime(): { mime: string; ext: string } | null {
  if (typeof MediaRecorder === 'undefined') return null
  return VIDEO_MIMES.find((m) => MediaRecorder.isTypeSupported(m.mime)) ?? null
}

export interface RunOptions {
  onProgress?: (fraction: number) => void
  signal?: AbortSignal
  /** Video export only: also write `mix` (the sound of the video and the added clips) into the file. */
  audio?: boolean
  /** The finished mix to encode as the sound track (stereo PCM from 0 s); nothing is written when absent. */
  mix?: Pcm | null
  /**
   * The look at timeline time `t` (s): Audio FX modulate the settings over time. Must be a snapshot taken when the
   * export starts (see captureSettingsAt) and return a settings object with the same layout (cols, font, charset);
   * only `fxCols` may differ per frame (the output size still comes from `cols`). When absent the settings passed to
   * the export are used for every frame.
   */
  settingsAt?: (t: number) => Settings
  /** Video export only: bitrate tier (default High). */
  quality?: VideoQuality
  /** A social frame (see frames.ts): the output has that frame's standard size instead of the cell grid's own. */
  frame?: SizePreset | null
  /** Stamp the "made with" credit in the bottom-right corner of every frame. */
  watermark?: boolean
}

const ALPHA_MIMES = VIDEO_MIMES.slice(0, 2) // VP9, VP8

// There is no feature test for "the recording keeps the alpha channel": Chromium does, other browsers may drop it.
export function canExportTransparentVideo(): boolean {
  return typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement !== 'undefined' && 'captureStream' in HTMLCanvasElement.prototype && ALPHA_MIMES.some((m) => MediaRecorder.isTypeSupported(m.mime))
}

/** Records exactly one pass of the clip in real time (fallback when WebCodecs is missing); `transparent`: WebM VP9/VP8 on a canvas that is never filled. */
async function recordRealtime(
  source: FrameSource,
  s: Settings,
  scale: number,
  opts: RunOptions = {},
  transparent = false,
): Promise<{ blob: Blob; ext: string; mime: string }> {
  s = { ...s }
  const choice = transparent ? (ALPHA_MIMES.find((m) => MediaRecorder.isTypeSupported(m.mime)) ?? null) : pickVideoMime()
  if (!choice) throw new Error('This browser does not support video recording.')
  if (!source.isAnimated) throw new Error('The source is not animated.')
  const canvas = document.createElement('canvas')
  const pipe = new AsciiPipeline(canvas)
  const k = exportSize(source, s, scale, opts.frame).scale // the recorder films the canvas as is: the frame's ratio, not its exact size
  const wasPlaying = source.playing
  const prevTime = source.time
  source.pause()
  await source.seek(0)
  const at = (t: number) => ({ ...stampFinishTime(opts.settingsAt ? opts.settingsAt(t) : s, t), transparentBg: transparent }) // the renderer clears instead of filling when transparent
  const first = pipe.process(source, at(0), k)
  const mark = opts.watermark ? makeWatermark(first.width, first.height, s.bgColor, transparent) : null
  if (mark) drawWatermark(canvas.getContext('2d')!, mark)

  const stream = canvas.captureStream(30)
  const rec = new MediaRecorder(stream, { mimeType: choice.mime, videoBitsPerSecond: transparent ? 25_000_000 : 8_000_000 })
  const chunks: Blob[] = []
  rec.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data)
  }
  const stopped = new Promise<void>((resolve) => {
    rec.onstop = () => resolve()
  })
  const look = () => at(source.time)
  const paint = () => {
    pipe.process(source, look(), k)
    if (mark) drawWatermark(canvas.getContext('2d')!, mark)
  }
  const unsub = source.subscribe(paint)
  const timer = setInterval(() => {
    if (source.duration > 0) opts.onProgress?.(Math.min(1, source.time / source.duration))
  }, 150)
  try {
    rec.start(250)
    await source.playOnce(opts.signal)
    paint()
    await new Promise((r) => setTimeout(r, 120))
  } finally {
    clearInterval(timer)
    unsub()
    if (rec.state !== 'inactive') rec.stop()
    await stopped
    stream.getTracks().forEach((t) => t.stop())
    pipe.dispose()
    await source.seek(prevTime)
    if (wasPlaying) source.play()
  }
  if (opts.signal?.aborted) throw new ExportAbort()
  opts.onProgress?.(1)
  const blob = new Blob(chunks, { type: choice.mime.split(';')[0] })
  return { blob, ext: choice.ext, mime: choice.mime }
}

// --- frame-by-frame encoding (WebCodecs) ---------------------------------
// Every output frame is seeked, rendered and encoded on its own, so the result has an even frame
// rate no matter how long a frame takes to draw. Real-time recording is only the fallback.

const VIDEO_FPS = 30

/** Output frames of a clip of `duration` seconds. */
export function videoFrameCount(duration: number): number {
  return Math.max(1, Math.round(duration * VIDEO_FPS))
}
/**
 * The source time output frame `i` samples: the middle of its slot, kept inside [0, duration). Sampling exactly on a frame
 * boundary can land on the previous source frame and show as a repeated frame.
 */
export function videoSlotTime(i: number, duration: number): number {
  return Math.min((i + 0.5) / VIDEO_FPS, Math.max(0, duration - 1e-3))
}
/** Longest side and largest picture of a video export (4K UHD); bigger requests are scaled down to fit. */
const VIDEO_MAX_SIDE = 3840
const VIDEO_MAX_PIXELS = 3840 * 2160
/** One second: seeking stays quick, and the extra key frames cost little at these bitrates. */
const KEYFRAME_EVERY = 30
/** Additional video decoders used while exporting a video file. */
const EXTRA_READERS = 2
/** How many times normal speed a video is played while its frames are captured. */
const SCAN_RATE = 3
/** How many captured frames are double-checked against seeking after a capture pass. */
const SCAN_SAMPLES = 8

export type VideoQuality = 'standard' | 'high' | 'maximum'
/**
 * Bits per pixel and second of picture at 30 fps (thousands of sharp dots plus soft glow are close to the worst case for a block
 * codec), with an absolute cap so a 4K export does not ask for hundreds of Mbps (the whole file is assembled in memory).
 */
const QUALITY_TIERS: Record<VideoQuality, { label: string; bpp: number; cap: number }> = {
  standard: { label: 'Standard', bpp: 0.25, cap: 40e6 },
  high: { label: 'High', bpp: 0.5, cap: 70e6 },
  maximum: { label: 'Maximum', bpp: 0.9, cap: 110e6 },
}
export const VIDEO_QUALITY_OPTIONS = (Object.keys(QUALITY_TIERS) as VideoQuality[]).map((value) => ({ value, label: QUALITY_TIERS[value].label }))
export const DEFAULT_VIDEO_QUALITY: VideoQuality = 'high'
export const isVideoQuality = (v: unknown): v is VideoQuality => typeof v === 'string' && v in QUALITY_TIERS
const MIN_BITRATE = 4e6

/** Target bitrate (bits per second) of a `width` x `height` video at `quality`. */
export function videoBitrate(width: number, height: number, quality: VideoQuality): number {
  const t = QUALITY_TIERS[quality]
  return Math.round(Math.min(t.cap, Math.max(MIN_BITRATE, width * height * VIDEO_FPS * t.bpp)))
}

type MuxCodec = 'avc' | 'vp9' | 'av1'

// H.264 levels: [level_idc, MaxFS (macroblocks per frame), MaxMBPS (macroblocks per second), MaxBR (kbit/s, x1.25 for High profile)].
const AVC_LEVELS: [number, number, number, number][] = [
  [0x1f, 3600, 108000, 14000],
  [0x20, 5120, 216000, 20000],
  [0x28, 8192, 245760, 20000],
  [0x29, 8192, 245760, 50000],
  [0x2a, 8704, 522240, 50000],
  [0x32, 22080, 589824, 135000],
  [0x33, 36864, 983040, 240000],
  [0x34, 36864, 2073600, 240000],
]

/** `avc1.PPCCLL` strings for the profile whose level (from the lowest that fits the picture, frame rate and bitrate) fits; a few levels up as spares. */
function avcCodecs(profile: number, factor: number, width: number, height: number, bitrate: number, spares: number): string[] {
  const mbs = Math.ceil(width / 16) * Math.ceil(height / 16)
  const fits = AVC_LEVELS.filter(([, fs, mbps, br]) => mbs <= fs && mbs * VIDEO_FPS <= mbps && bitrate <= br * 1000 * factor)
  const hex = (n: number) => n.toString(16).padStart(2, '0')
  return fits.slice(0, spares).map(([idc]) => `avc1.${hex(profile)}00${hex(idc)}`)
}

/** Codec candidates in order of preference for this picture: H.264 High at a fitting level, Main, Baseline, then VP9 and AV1. */
export function codecCandidates(width: number, height: number, bitrate: number): { codec: string; mux: MuxCodec }[] {
  const avc = (codec: string) => ({ codec, mux: 'avc' as const })
  return [
    ...avcCodecs(0x64, 1.25, width, height, bitrate, 3).map(avc),
    ...avcCodecs(0x4d, 1, width, height, bitrate, 2).map(avc),
    ...avcCodecs(0x42, 1, width, height, bitrate, 2).map(avc),
    { codec: 'vp09.00.51.08', mux: 'vp9' },
    { codec: 'vp09.00.40.08', mux: 'vp9' },
    { codec: 'av01.0.12M.08', mux: 'av1' },
  ]
}

/**
 * First codec that can encode this picture at this bitrate. Variable bitrate and the quality latency mode are asked for first
 * (`realtime` swaps the latter for live recording); a browser that refuses them gets the plain configuration.
 */
export async function pickEncoder(width: number, height: number, bitrate: number, realtime = false) {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null
  for (const c of codecCandidates(width, height, bitrate)) {
    const plain: VideoEncoderConfig = { codec: c.codec, width, height, bitrate, framerate: VIDEO_FPS }
    const tuned: VideoEncoderConfig = { ...plain, bitrateMode: 'variable', latencyMode: realtime ? 'realtime' : 'quality' }
    for (const config of [tuned, plain]) {
      try {
        if ((await VideoEncoder.isConfigSupported(config)).supported) return { config, mux: c.mux }
      } catch {
        /* try the next configuration */
      }
    }
  }
  return null
}

/** Scale and even pixel size (H.264 needs even sides) of a video export, at most `maxSide` on the long side and 4K in area. */
export function videoSize(source: FrameSource, s: Settings, scale: number, maxSide = VIDEO_MAX_SIDE, frame: SizePreset | null = null): { width: number; height: number; scale: number } {
  if (frame) {
    const t = presetVideoSize(frame, maxSide, VIDEO_MAX_PIXELS)
    return { width: t.width, height: t.height, scale: scaleForWidth(source, s, t.width) }
  }
  let size = exportSize(source, s, scale)
  const side = Math.max(size.width, size.height)
  const area = size.width * size.height
  const k = Math.min(1, maxSide / side, Math.sqrt(VIDEO_MAX_PIXELS / area))
  if (k < 1) size = exportSize(source, s, size.scale * k)
  // Rounding in the layout can leave a few pixels over; shrink until the limits hold.
  for (let i = 0; i < 4 && (Math.max(size.width, size.height) > maxSide || size.width * size.height > VIDEO_MAX_PIXELS); i++) size = exportSize(source, s, size.scale * 0.995)
  return { width: size.width & ~1, height: size.height & ~1, scale: size.scale }
}

export interface VideoPlan {
  width: number
  height: number
  /** Render scale that produces exactly width x height. */
  scale: number
  bitrate: number
  quality: VideoQuality
  picked: NonNullable<Awaited<ReturnType<typeof pickEncoder>>>
  /** Short remarks for the user: the picture or the bitrate had to be reduced. */
  notes: string[]
}

const probeCache = new Map<string, Promise<{ picked: VideoPlan['picked']; bitrate: number; quality: VideoQuality | 'low' } | null>>()
const QUALITY_ORDER: VideoQuality[] = ['maximum', 'high', 'standard']

/** The best tier (the wanted one, else lower ones) some encoder accepts for this picture size. Remembered. */
function probeSize(width: number, height: number, quality: VideoQuality) {
  const key = `${width}x${height}|${quality}`
  let hit = probeCache.get(key)
  if (!hit) {
    hit = (async () => {
      const tiers = QUALITY_ORDER.slice(QUALITY_ORDER.indexOf(quality))
      for (const q of tiers) {
        const bitrate = videoBitrate(width, height, q)
        const picked = await pickEncoder(width, height, bitrate)
        if (picked) return { picked, bitrate, quality: q }
      }
      const bitrate = Math.round(videoBitrate(width, height, 'standard') / 2)
      const picked = await pickEncoder(width, height, bitrate)
      return picked ? { picked, bitrate, quality: 'low' as const } : null
    })()
    if (probeCache.size >= 32) probeCache.clear()
    probeCache.set(key, hit)
    void hit.catch(() => probeCache.delete(key))
  }
  return hit
}

/**
 * What a video export at `scale` and `quality` will really be: the wanted size and bitrate if an encoder accepts them,
 * otherwise the largest size (4K, QHD, 1080p, ...) and the highest bitrate that one does, with notes saying what changed.
 */
export async function planVideo(source: FrameSource, s: Settings, scale: number, quality: VideoQuality, frame: SizePreset | null = null): Promise<VideoPlan | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null
  const wanted = videoSize(source, s, scale, VIDEO_MAX_SIDE, frame)
  const seen = new Set<string>()
  for (const cap of [VIDEO_MAX_SIDE, 2560, 1920, 1280, 960]) {
    const size = videoSize(source, s, scale, cap, frame)
    const key = `${size.width}x${size.height}`
    if (seen.has(key) || size.width < 16 || size.height < 16) continue
    seen.add(key)
    const found = await probeSize(size.width, size.height, quality)
    if (!found) continue
    const notes: string[] = []
    if (size.width !== wanted.width || size.height !== wanted.height) notes.push(`This browser cannot encode ${wanted.width} x ${wanted.height}; the video is ${size.width} x ${size.height}.`)
    if (found.quality !== quality) notes.push(`${QUALITY_TIERS[quality].label} was refused for this size; encoded at ${Math.round(found.bitrate / 1e6)} Mbps.`)
    return { ...size, bitrate: found.bitrate, quality, picked: found.picked, notes }
  }
  return null
}

// ------------------------------------------------------------------ audio
// The mix (the video's own sound plus the added clips, see mixdown) is encoded once up front and written into the
// MP4 next to the ASCII picture. Everything here is optional: any failure simply means a silent video.

interface AudioTrack {
  mux: 'aac' | 'opus'
  sampleRate: number
  channels: number
  chunks: { chunk: EncodedAudioChunk; meta?: EncodedAudioChunkMetadata }[]
}

const AUDIO_CODECS: { codec: string; mux: 'aac' | 'opus' }[] = [
  { codec: 'mp4a.40.2', mux: 'aac' }, // plays everywhere
  { codec: 'opus', mux: 'opus' }, // where the browser has no AAC encoder
]
const AUDIO_BLOCK = 4800 // frames per encoder input, 0.1 s at 48 kHz

/** Whether this browser can encode an audio track at all. */
export function canExportAudio(): boolean {
  return typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined'
}

/** Encodes `mix` (cut to `duration` seconds: the sound stops where the picture stops). Null when there is nothing to write or no encoder. */
async function encodeAudio(mix: Pcm, duration: number, signal?: AbortSignal): Promise<AudioTrack | null> {
  if (!canExportAudio() || mix.channels.length === 0) return null
  const channels = Math.min(2, mix.channels.length)
  const sampleRate = mix.sampleRate
  const planes = mix.channels.slice(0, channels)
  const total = Math.min(planes[0]!.length, Math.round(duration * sampleRate))
  if (total <= 0) return null
  let picked: { config: AudioEncoderConfig; mux: 'aac' | 'opus' } | null = null
  for (const c of AUDIO_CODECS) {
    const config: AudioEncoderConfig = { codec: c.codec, sampleRate, numberOfChannels: channels, bitrate: 160_000 }
    try {
      if ((await AudioEncoder.isConfigSupported(config)).supported) {
        picked = { config, mux: c.mux }
        break
      }
    } catch {
      /* try the next codec */
    }
  }
  if (!picked) return null

  const track: AudioTrack = { mux: picked.mux, sampleRate, channels, chunks: [] }
  let failure: unknown = null
  const encoder = new AudioEncoder({
    output: (chunk, meta) => track.chunks.push({ chunk, meta }),
    error: (e) => (failure = e),
  })
  try {
    encoder.configure(picked.config)
    for (let at = 0; at < total; at += AUDIO_BLOCK) {
      if (signal?.aborted) throw new ExportAbort()
      if (failure) throw failure
      const n = Math.min(AUDIO_BLOCK, total - at)
      const data = new Float32Array(n * channels)
      planes.forEach((plane, c) => data.set(plane.subarray(at, at + n), c * n))
      const block = new AudioData({ format: 'f32-planar', sampleRate, numberOfFrames: n, numberOfChannels: channels, timestamp: Math.round((at / sampleRate) * 1e6), data })
      encoder.encode(block)
      block.close()
      if (encoder.encodeQueueSize > 16) await new Promise((r) => setTimeout(r))
    }
    await encoder.flush()
    if (failure) throw failure
  } finally {
    if (encoder.state !== 'closed') encoder.close()
  }
  return track.chunks.length ? track : null
}

/** Conversion and drawing options of one output frame. */
interface FrameOptions {
  convert: ReturnType<typeof buildOptions>['convert']
  render: RenderOptions
}

/** Everything a renderer needs to turn one converted frame into a VideoFrame. */
export interface RenderJob {
  frame: AsciiFrame
  options: RenderOptions
  scale: number
  /** Even output size in pixels. */
  width: number
  height: number
  /** Microseconds. */
  timestamp: number
  duration: number
  /** `width` x `height` is a fixed output size the rendered picture is stretched to when its cell grid comes out a few pixels different. */
  fit?: boolean
  /** Convert to BT.709 limited-range I420 here (see yuv.ts) instead of handing RGB to the browser's own conversion. */
  yuv: boolean
  /** Pre-rendered credit blended into the finished RGBA picture (see watermark.ts). */
  watermark?: Pick<WatermarkPatch, 'x' | 'y' | 'width' | 'height' | 'data'> | null
}

/** Colour description written into the file for frames made by `rgbaToI420`; the encoder's own metadata may be missing it or differ. */
function tagColor(meta?: EncodedVideoChunkMetadata): EncodedVideoChunkMetadata | undefined {
  if (!meta?.decoderConfig) return meta
  return { ...meta, decoderConfig: { ...meta.decoderConfig, colorSpace: BT709_TAG } }
}

/** Marks failures of the I420 path, so the export can be retried with the browser's own conversion. */
const yuvError = (e: unknown) => new Error(`I420: ${e instanceof Error ? e.message : String(e)}`)
/** Set once the I420 path failed in this browser; later exports go straight to the browser's own RGB conversion. */
let yuvUnsafe = false

interface FrameRenderer {
  /** How many frames may be rendering at once. */
  readonly slots: number
  render(job: RenderJob): Promise<VideoFrame>
  close(): void
}

/** Renders on worker threads, so several frames are drawn at the same time. */
function workerRenderer(count: number): FrameRenderer {
  const workers: Worker[] = []
  const idle: Worker[] = []
  const waiting: ((w: Worker) => void)[] = []
  const jobs = new Map<number, { resolve: (f: VideoFrame) => void; reject: (e: unknown) => void }>()
  let nextId = 0
  const failAll = (e: unknown) => {
    for (const j of jobs.values()) j.reject(e)
    jobs.clear()
  }
  for (let i = 0; i < count; i++) {
    const w = new Worker(new URL('./render.worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (e: MessageEvent<{ id: number; frame?: VideoFrame; error?: string }>) => {
      const job = jobs.get(e.data.id)
      jobs.delete(e.data.id)
      if (e.data.frame) job?.resolve(e.data.frame)
      else job?.reject(new Error(e.data.error ?? 'Worker render failed.'))
      const next = waiting.shift()
      if (next) next(w)
      else idle.push(w)
    }
    w.onerror = (e) => failAll(new Error(e.message || 'Render worker failed to start.'))
    workers.push(w)
    idle.push(w)
  }
  return {
    slots: count,
    async render(job) {
      const w = idle.pop() ?? (await new Promise<Worker>((r) => waiting.push(r)))
      return new Promise<VideoFrame>((resolve, reject) => {
        const id = nextId++
        jobs.set(id, { resolve, reject })
        w.postMessage({ id, job }, [job.frame.glyph.buffer, job.frame.rgb.buffer, job.frame.lum.buffer])
      })
    },
    close() {
      failAll(new ExportAbort())
      for (const w of workers) w.terminate()
    },
  }
}

/** Same work on the main thread, for browsers without OffscreenCanvas text or workers. */
function localRenderer(): FrameRenderer {
  const canvas = document.createElement('canvas')
  const renderer = new Renderer(canvas)
  const out = document.createElement('canvas')
  const octx = out.getContext('2d', { alpha: false, willReadFrequently: true })!
  let i420: Uint8Array | null = null
  return {
    slots: 1,
    async render(job) {
      renderer.render(job.frame, job.options, job.scale)
      if (out.width !== job.width || out.height !== job.height) {
        out.width = job.width
        out.height = job.height
      }
      octx.imageSmoothingQuality = 'high'
      octx.drawImage(canvas, 0, 0, job.width, job.height)
      if (job.watermark) drawWatermark(octx, job.watermark)
      if (!job.yuv) return new VideoFrame(out, { timestamp: job.timestamp, duration: job.duration })
      try {
        i420 = rgbaToI420(octx.getImageData(0, 0, job.width, job.height).data, job.width, job.height, i420)
        return new VideoFrame(i420, {
          format: 'I420', codedWidth: job.width, codedHeight: job.height, timestamp: job.timestamp, duration: job.duration, colorSpace: BT709_TAG,
        })
      } catch (e) {
        throw yuvError(e)
      }
    },
    close() {
      renderer.dispose()
      canvas.width = canvas.height = out.width = out.height = 0
    },
  }
}

async function encodeVideo(
  source: FrameSource,
  s: Settings,
  scale: number,
  opts: RunOptions,
  parallel: boolean,
  useScan: boolean,
  audio: AudioTrack | null,
  yuv: boolean,
): Promise<{ blob: Blob; ext: string; mime: string; plan: VideoPlan } | null> {
  const plan = await planVideo(source, s, scale, opts.quality ?? DEFAULT_VIDEO_QUALITY, opts.frame)
  if (!plan) return null
  const { picked } = plan
  const size = plan

  const o = buildOptions(s, source)
  // Video has no alpha channel, so the background colour is always painted.
  const baseOptions: FrameOptions = { convert: o.convert, render: { ...o.render, transparentBg: false } }
  const cores = navigator.hardwareConcurrency || 4
  // Pre-rendered once; blended into every frame (in the worker, or on the canvas for the main-thread renderer).
  const mark = opts.watermark ? makeWatermark(size.width, size.height, s.bgColor, false) : null
  // The muxer is its own chunk, fetched when the first video export starts (before the workers, so a failed fetch leaks none).
  const { ArrayBufferTarget, Muxer } = await import('mp4-muxer')
  const pool = parallel ? workerRenderer(Math.max(2, Math.min(6, cores - 2))) : localRenderer()
  const target = new ArrayBufferTarget()
  const muxer = new Muxer({
    target,
    video: { codec: picked.mux, width: size.width, height: size.height, frameRate: VIDEO_FPS },
    audio: audio ? { codec: audio.mux, numberOfChannels: audio.channels, sampleRate: audio.sampleRate } : undefined,
    fastStart: 'in-memory',
    // Audio encoders may start slightly before zero (encoder delay); shift instead of failing.
    firstTimestampBehavior: 'offset',
  })
  // The file is assembled in memory at the end, so the sound can go in before the picture.
  if (audio) for (const a of audio.chunks) muxer.addAudioChunk(a.chunk, a.meta)
  let failure: unknown = null
  // Anything that may unblock the loop (a rendered frame, the encoder catching up) calls wake().
  let waiters: (() => void)[] = []
  const wake = () => {
    const w = waiters
    waiters = []
    for (const r of w) r()
  }
  const wait = () => new Promise<void>((r) => waiters.push(r))
  let outputs = 0
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      outputs++
      muxer.addVideoChunk(chunk, yuv ? tagColor(meta) : meta)
    },
    error: (e) => {
      // An encoder that fails before producing anything may not take I420 frames: the next attempt hands it RGB instead.
      if (yuv && outputs === 0) yuvUnsafe = true
      failure = e
      wake()
    },
  })
  try {
    encoder.configure(picked.config)
  } catch (e) {
    pool.close()
    encoder.close()
    throw e
  }
  encoder.ondequeue = wake

  const total = videoFrameCount(source.duration)
  const frameUs = 1e6 / VIDEO_FPS
  // Frames finish out of order on the workers but must be encoded in order.
  const ready = new Map<number, VideoFrame>()
  let nextToEncode = 0
  let inFlight = 0
  const drain = () => {
    for (let f = ready.get(nextToEncode); f; f = ready.get(nextToEncode)) {
      ready.delete(nextToEncode)
      encoder.encode(f, { keyFrame: nextToEncode % KEYFRAME_EVERY === 0 })
      f.close()
      nextToEncode++
      opts.onProgress?.(nextToEncode / total)
    }
  }
  const check = () => {
    if (opts.signal?.aborted) throw new ExportAbort()
    if (failure) throw failure
  }
  opts.signal?.addEventListener('abort', wake, { once: true })

  const wasPlaying = source.playing
  const prevTime = source.time
  source.pause()
  // The preview would otherwise redraw for every frame the export touches.
  source.silent = true
  // Seeking a video is slow, so a few extra decoders of the same clip share that work.
  const readers: FrameReader[] = []
  if (source.openReader) {
    try {
      for (let n = 0; n < EXTRA_READERS; n++) readers.push(await source.openReader())
    } catch (e) {
      console.warn('Could not open more decoders; exporting with fewer.', e)
    }
  }
  const window = pool.slots * 4
  const slotTime = (i: number) => videoSlotTime(i, source.duration)
  // The look of output frame `i`: the Audio FX settings of its slot time. The font and glyph ramp always come from the
  // base settings; the column count may follow the sound (`fxCols`), but the canvas keeps the base grid's size
  // (render option `baseGrid`), so every frame has the size the encoder was configured for.
  // Finish overlays animate with the slot time, so a frame needs its own look even when nothing else varies over time.
  const settingsAt = opts.settingsAt || finishAnimated(s) ? (tm: number) => stampFinishTime(opts.settingsAt ? opts.settingsAt(tm) : s, tm) : undefined
  const optionCache = new Map<number, FrameOptions>()
  let lastLook: Settings | null = null
  let lastOptions: FrameOptions = baseOptions
  const optsFor = (i: number): FrameOptions => {
    if (!settingsAt) return baseOptions
    const hit = optionCache.get(i)
    if (hit) return hit
    const st = settingsAt(slotTime(i))
    let made: FrameOptions
    if (st === s) made = baseOptions
    else if (st === lastLook) made = lastOptions
    else {
      // Whatever the settings say, the base column count is the one of `s`: only `fxCols` moves the grid.
      const m = buildOptions(st.cols === s.cols ? st : { ...st, cols: s.cols }, source)
      made = {
        convert: { ...m.convert, charAspect: o.convert.charAspect, rampLength: o.convert.rampLength },
        render: { ...m.render, transparentBg: false, ramp: m.render.text ? m.render.ramp : o.render.ramp, fontFamily: o.render.fontFamily, fontSize: o.render.fontSize, bold: o.render.bold },
      }
      lastLook = st
      lastOptions = made
    }
    if (optionCache.size >= 128) optionCache.delete(optionCache.keys().next().value!)
    optionCache.set(i, made)
    return made
  }
  // Frame capture converts a source frame once and reuses it for the output frames it covers. When the column count moves
  // with the sound those frames can need different grids, so the capture converts a frame once per grid its slots need
  // (see `settle`); a slot whose grid was not prepared is read by seeking instead, so the result stays exact.
  let colsVary = false
  if (settingsAt) {
    // A grid text is stamped and the code panel's build hides cells in the converted frame (both change with time), so such frames are converted per slot like moving grids.
    for (let i = 0; i < total && !colsVary; i++) {
      const st = settingsAt(slotTime(i))
      colsVary = st.fxCols !== undefined || !!st.texts?.some((t) => t.mode === 'grid') || !!st.code?.build
    }
  }
  // Converter options are plain numbers and flags, so their text tells two looks apart (and equal ones together).
  const lookKeys = new WeakMap<object, string>()
  const lookKey = (c: FrameOptions['convert']) => {
    let k = lookKeys.get(c)
    if (k === undefined) lookKeys.set(c, (k = JSON.stringify(c)))
    return k
  }
  // A still picture with a clock looks the same at every moment: its id lets the converter read the pixels once, not per frame.
  const stillId = source.kind === 'image' ? source.frameId : undefined
  const view = (from: Pick<FrameReader, 'draw'>) => ({ width: source.width, height: source.height, draw: from.draw.bind(from), frameId: stillId })

  /** Sends one converted frame off to be drawn as output frame `i`. */
  const dispatch = (i: number, f: AsciiFrame) => {
    // Converters reuse their buffers, so each job gets its own copy to hand to a worker.
    const frame: AsciiFrame = { cols: f.cols, rows: f.rows, glyph: f.glyph.slice(), rgb: f.rgb.slice(), lum: f.lum.slice() }
    inFlight++
    pool
      .render({ frame, options: optsFor(i).render, scale: size.scale, width: size.width, height: size.height, fit: !!opts.frame, watermark: mark, timestamp: Math.round(i * frameUs), duration: Math.round(frameUs), yuv })
      .then(
        (vf) => {
          ready.set(i, vf)
          drain()
        },
        (e) => (failure ??= e),
      )
      .finally(() => {
        inFlight--
        wake()
      })
  }

  // Output frames that have to be fetched by seeking, in ascending order.
  const todo: number[] = []
  let todoAt = 0
  let scanning = false

  /** Takes frames off `todo`, seeks its own decoder to each and dispatches it. */
  const runLane = async (lane: Pick<FrameReader, 'seek' | 'draw'>) => {
    const converter = new Converter()
    const from = view(lane)
    for (;;) {
      check()
      if (todoAt >= todo.length) {
        if (!scanning) return
        await wait()
        continue
      }
      // Never hold back the frame the encoder is waiting for, only frames far ahead of it.
      if (inFlight >= pool.slots * 2 || encoder.encodeQueueSize > 8 || todo[todoAt]! - nextToEncode > window) {
        await wait()
        continue
      }
      const i = todo[todoAt++]!
      await lane.seek(slotTime(i))
      dispatch(i, converter.convert(from, optsFor(i).convert))
      // On the main thread nothing else yields, so give the page a chance to paint now and then.
      if (!parallel && i % 4 === 3) await new Promise((r) => setTimeout(r))
    }
  }

  // A few captured frames are kept and compared with seeked ones at the end, see below.
  // `convert` is the convert-side options the captured frame was made with.
  const samples: { i: number; glyph: Uint16Array; convert: FrameOptions['convert'] }[] = []
  let scan: FrameScan | null = null
  try {
    const lanes: Promise<void>[] = []
    if (useScan && parallel && readers.length > 0 && source.scan) {
      // Fast path: play the clip through quickly and take every frame the browser shows. Decoding
      // in order is far cheaper than seeking; frames the browser skipped go to `todo` and are
      // fetched by the extra decoders meanwhile.
      scanning = true
      const converter = new Converter()
      const from = view(source)
      // `frame` is the conversion for the first output slot it serves (`convert` its options). With a moving column count,
      // `variants` also holds the conversions for the other grids its later slots need, by lookKey.
      let prev: { t: number; frame: AsciiFrame; convert: FrameOptions['convert']; variants: Map<string, AsciiFrame> } | null = null
      let gap = Infinity // shortest time between two source frames seen so far
      let nextSlot = 0
      const sampleEvery = Math.max(1, Math.floor(total / (SCAN_SAMPLES + 1)))
      /** Output frames before `until` show the last captured frame, unless it is too old for them. */
      const settle = (until: number) => {
        for (const end = Math.min(total, until); nextSlot < end; nextSlot++) {
          // With a moving column count the slot needs the conversion made for its own grid; without one, the first slot's.
          const convert = colsVary ? optsFor(nextSlot).convert : prev?.convert
          const frame = prev && convert ? (colsVary ? prev.variants.get(lookKey(convert)) : prev.frame) : undefined
          if (prev && frame && convert && slotTime(nextSlot) - prev.t <= gap * 1.25 + 1e-4) {
            dispatch(nextSlot, frame)
            if (nextSlot % sampleEvery === sampleEvery - 1 && nextSlot + 1 < total) samples.push({ i: nextSlot, glyph: frame.glyph.slice(), convert })
          } else {
            todo.push(nextSlot)
          }
        }
      }
      const busy = () => inFlight >= pool.slots * 3 || nextSlot - nextToEncode > window * 2 || encoder.encodeQueueSize > 8
      scan = source.scan(
        SCAN_RATE,
        (t) => {
          if (prev && t <= prev.t) return
          if (prev) gap = Math.min(gap, t - prev.t)
          const first = Math.ceil((t - 1e-4) * VIDEO_FPS - 0.5)
          settle(first)
          // The frame is converted with the options of the first output frame it will serve. When the column count follows
          // the sound it is also converted for every other grid among the slots it is likely to serve (normally one to three,
          // as columns move in small steps); render-side Audio FX are exact per frame anyway, see dispatch.
          const slot = Math.min(total - 1, Math.max(0, first))
          const copy = (f: AsciiFrame): AsciiFrame => ({ cols: f.cols, rows: f.rows, glyph: f.glyph.slice(), rgb: f.rgb.slice(), lum: f.lum.slice() })
          const convert = optsFor(slot).convert
          const frame = copy(converter.convert(from, convert))
          const variants = new Map<string, AsciiFrame>()
          if (colsVary) {
            variants.set(lookKey(convert), frame)
            const reach = Number.isFinite(gap) ? Math.ceil(gap * 1.25 * VIDEO_FPS) : 3
            for (let k = slot + 1; k <= Math.min(total - 1, slot + reach); k++) {
              const c = optsFor(k).convert
              const key = lookKey(c)
              if (!variants.has(key)) variants.set(key, copy(converter.convert(from, c)))
            }
          }
          prev = { t, frame, convert, variants }
          if (busy()) scan?.pause()
          wake()
        },
        opts.signal,
      )
      for (const r of readers) lanes.push(runLane(r))
      if (scan) {
        let over = false
        void scan.done.then(() => {
          over = true
          wake()
        })
        while (!over && !failure && !opts.signal?.aborted) {
          await wait()
          if (!busy()) scan.resume()
        }
        scan.stop()
      }
      settle(total)
      scanning = false
      wake()
    } else {
      if (colsVary && useScan) plan.notes.push('The grid changes from frame to frame (columns following the sound, a grid text or the build of the code panel), so every frame is read one by one (slower).')
      for (let i = 0; i < total; i++) todo.push(i)
      for (const r of readers) lanes.push(runLane(r))
    }
    lanes.push(runLane(source))
    const results = await Promise.allSettled(lanes)
    const failed = results.find((r) => r.status === 'rejected')
    if (failed) throw (failed as PromiseRejectedResult).reason
    while (inFlight > 0) {
      await wait()
      check()
    }
    check()
    drain()
    if (nextToEncode !== total) throw new Error(`Only ${nextToEncode} of ${total} frames were produced.`)
    // Captured frames are only trusted if they are the frames seeking gives for the same moments.
    // Otherwise the browser handed out frames that do not match their timestamps, which would
    // show as jitter, and the export is redone by seeking.
    const reader = readers[0]
    if (samples.length && reader) {
      const converter = new Converter()
      const from = view(reader)
      // Seeked frames are converted with the options of the sample's capture, so only the pictures are compared.
      const at = async (i: number, convert: FrameOptions['convert']) => {
        await reader.seek(slotTime(i))
        return converter.convert(from, convert).glyph.slice()
      }
      const differ = (a: Uint16Array, b: Uint16Array) => {
        let n = 0
        for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) n++
        return n / Math.max(1, a.length)
      }
      let wrong = 0
      for (const sample of samples) {
        check()
        const convert = sample.convert
        const exact = await at(sample.i, convert)
        const off = differ(sample.glyph, exact)
        if (off > 0.02 && off > 0.5 * differ(exact, await at(sample.i + 1, convert))) wrong++
      }
      if (wrong >= 2) throw new ScanMismatch(wrong, samples.length)
    }
    await encoder.flush()
    check()
    muxer.finalize()
  } catch (e) {
    failure ??= e
    scanning = false
    wake()
    throw e
  } finally {
    scan?.stop()
    for (const r of readers) r.close()
    pool.close()
    for (const f of ready.values()) f.close()
    if (encoder.state !== 'closed') encoder.close()
    source.silent = false
    await source.seek(prevTime)
    if (wasPlaying) source.play()
  }
  return { blob: new Blob([target.buffer], { type: 'video/mp4' }), ext: 'mp4', mime: 'video/mp4', plan }
}

class ScanMismatch extends Error {
  constructor(wrong: number, of: number) {
    super(`${wrong} of ${of} captured frames did not match their timestamps.`)
  }
}

/** Set once frame capture proved unreliable in this browser, so later exports go straight to seeking. */
let scanUnreliable = false

export function canExportVideo(): boolean {
  return typeof VideoEncoder !== 'undefined' || pickVideoMime() !== null
}

/** One pass of the clip as a video file: encoded frame by frame, or recorded in real time as a fallback. */
export async function recordVideo(
  source: FrameSource,
  s: Settings,
  scale: number,
  opts: RunOptions = {},
): Promise<{ blob: Blob; ext: string; mime: string; audio: boolean; notes: string[]; width: number; height: number; bitrate: number }> {
  if (!source.isAnimated) throw new Error('The source is not animated.')
  // The settings are live while the export runs; every frame must use the ones it started with.
  s = { ...s }
  let audio: AudioTrack | null = null
  if (opts.audio && opts.mix) {
    try {
      audio = await encodeAudio(opts.mix, source.duration, opts.signal)
    } catch (e) {
      if (e instanceof ExportAbort) throw e
      console.warn('The sound could not be encoded; exporting a silent video.', e)
    }
  }
  // Fastest first: frame capture on worker threads, seeking on worker threads, the main thread,
  // and real-time recording as the last resort.
  const attempts = [
    { parallel: true, scan: true },
    { parallel: true, scan: false },
    { parallel: false, scan: false },
  ]
  // Own BT.709 conversion first; the browser's RGB conversion only after that path failed here.
  conversions: for (const yuv of [true, false]) {
    for (const a of attempts) {
      if (yuv === yuvUnsafe) continue
      if (a.scan && scanUnreliable) continue
      try {
        const encoded = await encodeVideo(source, s, scale, opts, a.parallel, a.scan, audio, yuv)
        if (encoded) {
          const { plan, ...file } = encoded
          return { ...file, audio: !!audio, notes: plan.notes, width: plan.width, height: plan.height, bitrate: plan.bitrate }
        }
        break conversions // no encoder for this size at all: nothing more to try but the recorder
      } catch (e) {
        if (e instanceof ExportAbort) throw e
        if (e instanceof ScanMismatch) scanUnreliable = true
        if (e instanceof Error && e.message.startsWith('I420:')) yuvUnsafe = true
        console.warn(`Video export attempt failed (${a.parallel ? 'workers' : 'main thread'}${a.scan ? ', frame capture' : ''}${yuv ? '' : ', RGB frames'}).`, e)
        opts.onProgress?.(0)
        if (yuv && yuvUnsafe) break
      }
    }
  }
  // The real-time recorder captures the canvas only, so this last resort is always silent.
  return { ...(await recordRealtime(source, s, scale, opts)), audio: false, notes: [] as string[], width: 0, height: 0, bitrate: 0 }
}

/** One real-time pass of the clip as WebM with an alpha channel (no sound; the file has no duration in its header). */
export async function recordTransparentVideo(source: FrameSource, s: Settings, scale: number, opts: RunOptions = {}) {
  return recordRealtime(source, s, scale, opts, true)
}

// -------------------------------------------------------------------- GIF

export const GIF_MAX_FRAMES = 200
export const GIF_MAX_WIDTH = 720
const GIF_SAMPLE_FPS = 12

export interface GifPlan {
  /** Source time and display delay (ms) of each output frame. */
  frames: { t: number; delay: number }[]
  scale: number
  width: number
  height: number
  notices: string[]
}

export function planGif(source: FrameSource, s: Settings, scale: number, frame: SizePreset | null = null): GifPlan {
  const notices: string[] = []
  let k = scale
  let size = exportSize(source, s, k, frame)
  if (size.width > GIF_MAX_WIDTH) {
    notices.push(frame ? `GIF width is limited to ${GIF_MAX_WIDTH} px.` : `GIF width is limited to ${GIF_MAX_WIDTH} px; the scale was reduced to fit.`)
    if (frame) {
      const t = presetGifSize(frame, GIF_MAX_WIDTH)
      size = { width: t.width, height: t.height, scale: scaleForWidth(source, s, t.width) }
    } else {
      k = size.scale * (GIF_MAX_WIDTH / size.width)
      size = exportSize(source, s, k)
    }
  }
  let frames: GifPlan['frames']
  const times = source.frameTimes
  if (times && times.length) {
    const stride = Math.max(1, Math.ceil(times.length / GIF_MAX_FRAMES))
    frames = []
    for (let i = 0; i < times.length; i += stride) {
      const end = i + stride < times.length ? times[i + stride]! : source.duration
      frames.push({ t: times[i]!, delay: Math.max(20, Math.round((end - times[i]!) * 1000)) })
    }
    if (stride > 1) notices.push(`Frame count reduced to the ${GIF_MAX_FRAMES} limit (using every ${stride}th frame).`)
  } else {
    let count = Math.max(1, Math.round(source.duration * GIF_SAMPLE_FPS))
    if (count > GIF_MAX_FRAMES) {
      count = GIF_MAX_FRAMES
      notices.push(`Frame count reduced to the ${GIF_MAX_FRAMES} limit; frame rate lowered, duration kept.`)
    }
    const step = source.duration / count
    frames = Array.from({ length: count }, (_, i) => ({ t: i * step, delay: Math.max(20, Math.round(step * 1000)) }))
  }
  return { frames, scale: size.scale, width: size.width, height: size.height, notices }
}

export async function exportGif(source: FrameSource, s: Settings, scale: number, opts: RunOptions = {}): Promise<Blob> {
  if (!source.isAnimated) throw new Error('The source is not animated.')
  // The settings are live while the export runs; every frame must use the ones the plan was made for.
  s = { ...s }
  // The GIF encoder is its own chunk, fetched when the first GIF export starts (before the source is paused below).
  const { applyPalette, GIFEncoder, quantize } = await import('gifenc')
  const plan = planGif(source, s, scale, opts.frame)
  const fit = opts.frame ? document.createElement('canvas') : null
  const canvas = document.createElement('canvas')
  const pipe = new AsciiPipeline(canvas)
  const wasPlaying = source.playing
  const prevTime = source.time
  source.pause()
  const gif = GIFEncoder()
  const transparent = s.transparentBg
  const mark = opts.watermark ? makeWatermark(plan.width, plan.height, s.bgColor, transparent) : null
  try {
    for (let i = 0; i < plan.frames.length; i++) {
      if (opts.signal?.aborted) throw new ExportAbort()
      const f = plan.frames[i]!
      await source.seek(f.t)
      const layout = pipe.process(source, stampFinishTime(opts.settingsAt ? opts.settingsAt(f.t) : s, f.t), plan.scale)
      let width = layout.width
      let height = layout.height
      let from = canvas
      if (fit && (width !== plan.width || height !== plan.height)) {
        from = fitCanvas(fit, canvas, plan.width, plan.height)
        width = plan.width
        height = plan.height
      }
      const fctx = from.getContext('2d')!
      if (mark) drawWatermark(fctx, mark)
      const { data } = fctx.getImageData(0, 0, width, height)
      if (transparent) {
        const palette = quantize(data, 255, { format: 'rgba4444', oneBitAlpha: true })
        const index = applyPalette(data, palette, 'rgba4444')
        const ti = palette.findIndex((c) => c[3] === 0)
        gif.writeFrame(index, width, height, { palette, delay: f.delay, transparent: ti >= 0, transparentIndex: ti, dispose: 2 })
      } else {
        const palette = quantize(data, 256)
        const index = applyPalette(data, palette)
        gif.writeFrame(index, width, height, { palette, delay: f.delay })
      }
      opts.onProgress?.((i + 1) / plan.frames.length)
      await new Promise((r) => setTimeout(r))
    }
    gif.finish()
    return new Blob([gif.bytes() as BlobPart], { type: 'image/gif' })
  } finally {
    pipe.dispose()
    if (fit) fit.width = fit.height = 0
    await source.seek(prevTime)
    if (wasPlaying) source.play()
  }
}
