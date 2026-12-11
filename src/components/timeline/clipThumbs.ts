import { reactive } from 'vue'

// Small preview frames of a picture / GIF / video file for the timeline's picture track. Made on the side from the File
// itself (never from the app's own FrameSources, so playback is not touched), cached per File object: the entry goes away
// with the File. At most 10 frames per file (about 3 KB each as a JPEG data URL, 48 px high); a picture or GIF has one.

export type ThumbKind = 'image' | 'gif' | 'video'
export interface Thumbs {
  /** Width / height of a frame. */
  aspect: number
  /** Frames in order of time (s of the file), filled in over time. */
  frames: { t: number; url: string }[]
}

const HEIGHT = 48
const COUNT = 10
const SEEK_TIMEOUT = 2500
const META_TIMEOUT = 8000
const cache = new WeakMap<File, Thumbs>()
/** Videos are processed one at a time. */
let queue: Promise<void> = Promise.resolve()

/** The cached thumbnails of a file (started on first ask); a reactive object that fills in as frames arrive. */
export function requestThumbs(file: File, kind: ThumbKind, duration: number): Thumbs {
  const hit = cache.get(file)
  if (hit) return hit
  const th = reactive<Thumbs>({ aspect: 16 / 9, frames: [] })
  cache.set(file, th)
  if (kind === 'video') queue = queue.then(() => videoFrames(file, duration, th)).catch(() => {})
  else void imageFrame(file, th).catch(() => {})
  return th
}

/** The frame nearest to second `t` of the file, or null while there is none. */
export function nearestFrame(th: Thumbs, t: number): string | null {
  let best: string | null = null
  let bd = Infinity
  for (const f of th.frames) {
    const d = Math.abs(f.t - t)
    if (d < bd) {
      bd = d
      best = f.url
    }
  }
  return best
}

function snap(src: CanvasImageSource, w: number, h: number): string | null {
  if (!(w > 0) || !(h > 0)) return null
  const cw = Math.max(1, Math.round(HEIGHT * (w / h)))
  const cv = document.createElement('canvas')
  cv.width = cw
  cv.height = HEIGHT
  const ctx = cv.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(src, 0, 0, cw, HEIGHT)
  return cv.toDataURL('image/jpeg', 0.6)
}

async function imageFrame(file: File, th: Thumbs): Promise<void> {
  const bmp = await createImageBitmap(file)
  try {
    const url = snap(bmp, bmp.width, bmp.height)
    if (!url) return
    th.aspect = bmp.width / bmp.height
    th.frames.push({ t: 0, url })
  } finally {
    bmp.close()
  }
}

/** Resolves true on one of `ok` events, false on an `err` event or after `ms`. */
function wait(el: HTMLVideoElement, ok: string, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (v: boolean) => {
      clearTimeout(timer)
      el.removeEventListener(ok, onOk)
      el.removeEventListener('error', onErr)
      resolve(v)
    }
    const onOk = () => done(true)
    const onErr = () => done(false)
    const timer = setTimeout(() => done(false), ms)
    el.addEventListener(ok, onOk)
    el.addEventListener('error', onErr)
  })
}

async function videoFrames(file: File, duration: number, th: Thumbs): Promise<void> {
  const url = URL.createObjectURL(file)
  const v = document.createElement('video')
  try {
    v.muted = true
    v.playsInline = true
    v.preload = 'auto'
    v.src = url
    if (!(await wait(v, 'loadedmetadata', META_TIMEOUT))) return
    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : duration
    if (!(dur > 0) || !(v.videoWidth > 0) || !(v.videoHeight > 0)) return
    th.aspect = v.videoWidth / v.videoHeight
    for (let i = 0; i < COUNT; i++) {
      const t = ((i + 0.5) / COUNT) * dur
      const seeked = wait(v, 'seeked', SEEK_TIMEOUT)
      v.currentTime = t
      // A stuck seek only loses this frame; the queue goes on.
      if (!(await seeked)) continue
      const data = snap(v, v.videoWidth, v.videoHeight)
      if (data) th.frames.push({ t, url: data })
    }
  } finally {
    URL.revokeObjectURL(url)
    v.removeAttribute('src')
    v.load()
  }
}
