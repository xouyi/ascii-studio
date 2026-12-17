/// <reference lib="webworker" />
// Renders converted ASCII frames off the main thread and hands back VideoFrames for encoding.

import { Renderer } from './render'
import { ensureFamily } from './fonts'
import type { RenderJob } from './export'
import { blendWatermark } from './watermark'
import { BT709_TAG, rgbaToI420 } from './yuv'

let renderer: Renderer | null = null
/** Reused between frames: VideoFrame copies the data it is built from. */
let i420: Uint8Array | null = null

let from: OffscreenCanvas | null = null
let to: OffscreenCanvas | null = null
/** `data` (w x h RGBA) resampled to tw x th. */
function stretch(data: Uint8ClampedArray, w: number, h: number, tw: number, th: number): Uint8ClampedArray {
  from ??= new OffscreenCanvas(w, h)
  to ??= new OffscreenCanvas(tw, th)
  if (from.width !== w || from.height !== h) {
    from.width = w
    from.height = h
  }
  if (to.width !== tw || to.height !== th) {
    to.width = tw
    to.height = th
  }
  from.getContext('2d')!.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0)
  const ctx = to.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(from, 0, 0, tw, th)
  return ctx.getImageData(0, 0, tw, th).data
}

self.onmessage = async (e: MessageEvent<{ id: number; job: RenderJob }>) => {
  const { id, job } = e.data
  const port = self as unknown as Worker
  try {
    await ensureFamily(job.options.fontFamily)
    renderer ??= new Renderer(new OffscreenCanvas(2, 2) as unknown as HTMLCanvasElement)
    let { data, width, height } = renderer.renderPixels(job.frame, job.options, job.scale)
    // A fixed output size (social frames) stretches the picture by the few pixels the cell grid is off.
    if (job.fit && (width !== job.width || height !== job.height)) {
      data = stretch(data, width, height, job.width, job.height)
      width = job.width
      height = job.height
    }
    // Fonts are measured here again; a different result would not fit the encoder's frame size.
    if (width !== job.width || height !== job.height) throw new Error(`Worker layout ${width}x${height} differs from ${job.width}x${job.height}.`)
    if (job.watermark) blendWatermark(data, width, height, job.watermark)
    let frame: VideoFrame
    if (job.yuv) {
      // BT.709 limited range, converted here so the picture and the colour tags in the file agree (see yuv.ts).
      // A failure is reported as such, and the export is retried with the browser's own RGB conversion.
      try {
        i420 = rgbaToI420(data, width, height, i420)
        frame = new VideoFrame(i420, {
          format: 'I420', codedWidth: width, codedHeight: height, timestamp: job.timestamp, duration: job.duration, colorSpace: BT709_TAG,
        })
      } catch (err) {
        throw new Error(`I420: ${err instanceof Error ? err.message : String(err)}`)
      }
    } else {
      frame = new VideoFrame(data, { format: 'RGBX', codedWidth: width, codedHeight: height, timestamp: job.timestamp, duration: job.duration })
    }
    port.postMessage({ id, frame }, [frame])
  } catch (err) {
    port.postMessage({ id, error: err instanceof Error ? err.message : String(err) })
  }
}
