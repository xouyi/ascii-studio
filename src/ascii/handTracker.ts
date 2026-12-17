// Hand tracker for the camera's Portal: Google's MediaPipe hand landmarker, run on this page. The
// library, its wasm and the model are served from this site (public/mediapipe) and fetched only when
// Portal is first switched on; the camera picture never leaves the device.

import type { HandLandmarker, WasmFileset } from '@mediapipe/tasks-vision'
import type { Hand } from './portal'

// shortcut: SIMD build only (every current browser has it); add the nosimd files if old browsers matter
const WASM = '/mediapipe/wasm'
const MODEL = '/mediapipe/hand_landmarker.task'
/** At most this many detections a second. */
const MIN_GAP_MS = 1000 / 30

let fileset: Promise<WasmFileset> | null = null

/** The MediaPipe wasm, loaded once and shared with the segmenter. */
export function loadFileset(): Promise<WasmFileset> {
  fileset ??= import('@mediapipe/tasks-vision').then((m) => m.FilesetResolver.forVisionTasks(WASM)).catch((e) => {
    fileset = null
    throw e
  })
  return fileset
}

let landmarker: HandLandmarker | null = null
let loading: Promise<void> | null = null
/** Bumped by close(), so a load that finishes afterwards throws its result away. */
let generation = 0
let lastVideoTime = -1
let lastRun = -1e9
/** Set after the graphics-card tracker threw while detecting (seen on some phones): the next load uses the processor. */
let cpuOnly = false

/** Loads the library and the model. Rejects with a plain Error; resolves at once when already loaded. */
export function load(): Promise<void> {
  if (landmarker) return Promise.resolve()
  loading ??= (async () => {
    const gen = generation
    try {
      const { HandLandmarker } = await import('@mediapipe/tasks-vision')
      const wasm = await loadFileset()
      const make = (delegate: 'GPU' | 'CPU') => HandLandmarker.createFromOptions(wasm, { baseOptions: { modelAssetPath: MODEL, delegate }, runningMode: 'VIDEO', numHands: 2 })
      const made = await (cpuOnly ? make('CPU') : make('GPU').catch(() => make('CPU')))
      if (gen !== generation) made.close()
      else landmarker = made
    } catch (e) {
      throw new Error(`The hand tracker could not be loaded${e instanceof Error ? `: ${e.message}` : '.'}`)
    } finally {
      loading = null
    }
  })()
  return loading
}

/**
 * The hands in this camera frame as 21 points each, in normalized coordinates of the MIRRORED picture
 * (as the app shows it). Null when there was nothing to do: not loaded, no new frame, or the last
 * detection was less than a thirtieth of a second ago.
 */
export function detect(video: HTMLVideoElement, now: number): Hand[] | null {
  if (!landmarker || video.readyState < 2 || video.currentTime === lastVideoTime || now - lastRun < MIN_GAP_MS) return null
  lastVideoTime = video.currentTime
  lastRun = now
  try {
    return landmarker.detectForVideo(video, now).landmarks.map((h) => h.map((p) => ({ x: 1 - p.x, y: p.y })))
  } catch (e) {
    console.error(e)
    if (!cpuOnly) {
      cpuOnly = true
      landmarker.close()
      landmarker = null
      void load().catch(console.error)
    }
    return []
  }
}

export function close() {
  generation++
  loading = null
  landmarker?.close()
  landmarker = null
  lastVideoTime = -1
  lastRun = -1e9
}
