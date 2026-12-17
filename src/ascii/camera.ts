// Camera frame source: the webcam (or a shared screen) as a live feed. The stream stays in this page; it is never
// recorded, stored or sent anywhere.

import type { FrameSource } from './source'

export type LiveKind = 'camera' | 'screen'

class CameraSource implements FrameSource {
  readonly kind = 'video' as const
  readonly name: string
  readonly isAnimated = true
  readonly duration = 0
  readonly live = true
  readonly width: number
  readonly height: number
  silent = false
  /** Set when the camera stops by itself (unplugged, permission revoked). */
  notice?: string
  /** Called once when the camera stops by itself. */
  onended: (() => void) | null = null
  private listeners = new Set<() => void>()
  private rvfcId = 0
  private rafId = 0
  private disposed = false
  private hasRvfc: boolean
  private ended = false

  constructor(readonly video: HTMLVideoElement, private stream: MediaStream, private liveKind: LiveKind) {
    this.name = liveKind === 'screen' ? 'Screen' : 'camera'
    this.width = video.videoWidth
    this.height = video.videoHeight
    this.hasRvfc = 'requestVideoFrameCallback' in video
    for (const t of stream.getTracks()) t.addEventListener('ended', this.onTrackEnded)
    video.addEventListener('pause', this.emit)
    video.addEventListener('playing', this.emit)
    this.schedule()
  }

  get time() {
    return this.video.currentTime
  }
  get playing() {
    return !this.ended && !this.video.paused
  }
  /** Only a frozen feed has a stable picture; a playing feed has none (the converter must not cache it). */
  get frameId(): number | undefined {
    const v = this.video
    return v.paused && v.readyState >= 2 ? v.currentTime : undefined
  }

  private onTrackEnded = () => {
    if (this.ended || this.disposed) return
    if (this.stream.getTracks().some((t) => t.readyState === 'live')) return
    this.ended = true
    this.notice = this.liveKind === 'screen' ? 'Screen sharing stopped.' : 'The camera was disconnected.'
    this.video.pause() // keeps the last frame, which can still be exported
    this.emit()
    this.onended?.()
  }

  private emit = () => {
    if (this.silent || this.disposed) return
    for (const cb of [...this.listeners]) cb()
  }

  private schedule() {
    if (this.disposed) return
    if (this.hasRvfc) {
      this.rvfcId = this.video.requestVideoFrameCallback(() => {
        this.emit()
        this.schedule()
      })
    } else {
      this.rafId = requestAnimationFrame(() => {
        if (this.playing) this.emit()
        this.schedule()
      })
    }
  }

  play() {
    if (this.ended || this.disposed) return
    void this.video.play().catch(() => {})
  }
  pause() {
    this.video.pause()
  }
  async seek() {}
  async playOnce() {}

  /** Draws the current frame, mirrored horizontally for the camera (selfie view). */
  draw(ctx: CanvasRenderingContext2D, dw: number, dh: number) {
    if (this.video.readyState < 2) return
    ctx.save()
    if (this.liveKind === 'camera') {
      ctx.translate(dw, 0)
      ctx.scale(-1, 1)
    }
    ctx.drawImage(this.video, 0, 0, dw, dh)
    ctx.restore()
  }

  subscribe(cb: () => void) {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    if (this.hasRvfc) this.video.cancelVideoFrameCallback(this.rvfcId)
    cancelAnimationFrame(this.rafId)
    for (const t of this.stream.getTracks()) {
      t.removeEventListener('ended', this.onTrackEnded)
      t.stop()
    }
    this.video.removeEventListener('pause', this.emit)
    this.video.removeEventListener('playing', this.emit)
    this.video.pause()
    this.video.srcObject = null
    this.video.remove()
    this.listeners.clear()
  }
}

/**
 * Starts the camera, or the screen share picker. Rejects with the browser's DOMException (NotAllowedError, NotFoundError, ...)
 * or an Error named 'SecurityError' when the page is not a secure context. Any stream is stopped
 * when creation fails.
 */
export async function createCameraSource(kind: LiveKind = 'camera'): Promise<FrameSource> {
  const md = navigator.mediaDevices
  if (!window.isSecureContext || !(kind === 'screen' ? md?.getDisplayMedia : md?.getUserMedia)) {
    throw new DOMException('Capture needs a secure context.', 'SecurityError')
  }
  const stream =
    kind === 'screen'
      ? await md.getDisplayMedia({ video: true, audio: false })
      : await md.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }, audio: false })
  const video = document.createElement('video')
  try {
    video.muted = true
    video.playsInline = true
    video.setAttribute('muted', '')
    video.setAttribute('playsinline', '')
    video.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none'
    document.body.appendChild(video)
    video.srcObject = stream
    await new Promise<void>((resolve, reject) => {
      video.addEventListener('loadeddata', () => resolve(), { once: true })
      video.addEventListener('error', () => reject(new DOMException('The camera could not be read.', 'NotReadableError')), { once: true })
      setTimeout(() => reject(new DOMException('The camera gave no picture.', 'NotReadableError')), 10000)
    })
    await video.play()
    if (!video.videoWidth || !video.videoHeight) throw new DOMException('The camera gave no picture.', 'NotReadableError')
    return new CameraSource(video, stream, kind)
  } catch (e) {
    for (const t of stream.getTracks()) t.stop()
    video.srcObject = null
    video.remove()
    throw e
  }
}
