// Person segmenter for the camera's Mask: MediaPipe's selfie segmenter, run on this page. Loaded from
// public/mediapipe only when Mask is first switched on; the camera picture never leaves the device.

import type { ImageSegmenter } from '@mediapipe/tasks-vision'
import { loadFileset } from './handTracker'

const MODEL = '/mediapipe/selfie_segmenter.tflite'
/** At most this many segmentations a second. */
const MIN_GAP_MS = 1000 / 30

/** The chance that each pixel is the person, 0 to 1, row by row, in the camera's own (unmirrored) orientation. */
export interface Mask {
  data: Float32Array
  width: number
  height: number
}

let segmenter: ImageSegmenter | null = null
let loading: Promise<void> | null = null
/** Bumped by close(), so a load that finishes afterwards throws its result away. */
let generation = 0
let lastVideoTime = -1
let lastRun = -1e9
/** Set after the graphics-card segmenter threw (seen on some phones): the next load uses the processor. */
let cpuOnly = false

/** Loads the library and the model. Rejects with a plain Error; resolves at once when already loaded. */
export function load(): Promise<void> {
  if (segmenter) return Promise.resolve()
  loading ??= (async () => {
    const gen = generation
    try {
      const { ImageSegmenter } = await import('@mediapipe/tasks-vision')
      const wasm = await loadFileset()
      const make = (delegate: 'GPU' | 'CPU') => ImageSegmenter.createFromOptions(wasm, { baseOptions: { modelAssetPath: MODEL, delegate }, runningMode: 'VIDEO', outputConfidenceMasks: true, outputCategoryMask: false })
      const made = await (cpuOnly ? make('CPU') : make('GPU').catch(() => make('CPU')))
      if (gen !== generation) made.close()
      else segmenter = made
    } catch (e) {
      throw new Error(`The mask model could not be loaded${e instanceof Error ? `: ${e.message}` : '.'}`)
    } finally {
      loading = null
    }
  })()
  return loading
}

/** The person mask for this camera frame, or null when there was nothing to do (not loaded, no new frame, too soon, or a failed run). */
export function segment(video: HTMLVideoElement, now: number): Mask | null {
  if (!segmenter || video.readyState < 2 || video.currentTime === lastVideoTime || now - lastRun < MIN_GAP_MS) return null
  lastVideoTime = video.currentTime
  lastRun = now
  let out: Mask | null = null
  try {
    // The masks belong to the task and are valid only inside the callback: copy, and do not close them.
    segmenter.segmentForVideo(video, now, (r) => {
      // One mask is the person; with a background + person pair the person is the last.
      const m = r.confidenceMasks?.at(-1)
      if (m) out = { data: m.getAsFloat32Array().slice(), width: m.width, height: m.height }
    })
  } catch (e) {
    console.error(e)
    if (!cpuOnly) {
      cpuOnly = true
      segmenter.close()
      segmenter = null
      void load().catch(console.error)
    }
  }
  return out
}

export function close() {
  generation++
  loading = null
  segmenter?.close()
  segmenter = null
  lastVideoTime = -1
  lastRun = -1e9
}
