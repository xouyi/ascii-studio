// The live preview: converts on the main thread (the source can only be read there) and draws on a
// worker, so a large preview does not block input. At most one frame is being drawn; frames that
// arrive meanwhile are dropped and the latest one is drawn next.

import { buildOptions, AsciiPipeline } from './pipeline'
import { layoutFor, maxScaleFor } from './render'
import { ensureFont, fontNeedsLoad } from './fonts'
import type { Settings } from './settings'
import type { FrameSource } from './source'
import type { PreviewJob, PreviewReply } from './preview.worker'

/** Largest preview canvas in device pixels; larger boxes are drawn smaller and scaled up by CSS. */
export const PREVIEW_PIXELS = 1_500_000
/** Budget while an animated source plays: the worker's drawing time scales with pixels, so fewer pixels means more frames. */
export const PLAYING_PIXELS = 500_000

export interface PreviewShown {
  /** CSS size the canvas should have. */
  cssWidth: number
  cssHeight: number
  cols: number
  rows: number
}

export class PreviewRenderer {
  private pipeline: AsciiPipeline
  private ctx: CanvasRenderingContext2D
  private worker: Worker | null = null
  private busy = false
  private dirty = false
  private nextId = 0
  private meta: { id: number; kCss: number; k: number; cols: number; rows: number } | null = null

  /** Called when a frame has reached the canvas. */
  onShown: (shown: PreviewShown) => void = () => {}
  /** Called when a frame was dropped because the worker was busy and it has become free. */
  onIdle: () => void = () => {}

  constructor(private canvas: HTMLCanvasElement, useWorker = true) {
    this.pipeline = new AsciiPipeline(canvas)
    this.ctx = canvas.getContext('2d')!
    if (useWorker && typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
      try {
        this.worker = new Worker(new URL('./preview.worker.ts', import.meta.url), { type: 'module' })
        this.worker.onmessage = (e: MessageEvent<PreviewReply>) => this.onReply(e.data)
        this.worker.onerror = () => this.dropWorker()
      } catch {
        this.worker = null
      }
    }
  }

  private dropWorker() {
    this.worker?.terminate()
    this.worker = null
    this.busy = false
    this.meta = null
    this.onIdle()
  }

  private onReply(r: PreviewReply) {
    const meta = this.meta
    if (!meta || meta.id !== r.id) return
    this.busy = false
    this.meta = null
    if ('error' in r) {
      console.error(r.error)
      this.dropWorker()
      return
    }
    const c = this.canvas
    if (c.width !== r.width || c.height !== r.height) {
      c.width = r.width
      c.height = r.height
    }
    this.ctx.globalCompositeOperation = 'copy'
    this.ctx.drawImage(r.bitmap, 0, 0)
    this.ctx.globalCompositeOperation = 'source-over'
    r.bitmap.close()
    this.onShown({ cssWidth: (r.width * meta.kCss) / meta.k, cssHeight: (r.height * meta.kCss) / meta.k, cols: meta.cols, rows: meta.rows })
    if (this.dirty) {
      this.dirty = false
      this.onIdle()
    }
  }

  /**
   * Draws the source's current frame into a box of `boxW` x `boxH` CSS pixels, with at most `pixels` canvas pixels.
   * Returns false when the worker was busy and the frame was dropped (it is drawn later, on `onIdle`).
   */
  draw(source: FrameSource, s: Settings, boxW: number, boxH: number, dpr: number, pixels = PREVIEW_PIXELS): boolean {
    if (this.busy) {
      this.dirty = true
      return false
    }
    // A user font is measured only once loaded (getFont uses the default until then): load it, then draw again.
    if (fontNeedsLoad(s.fontId)) ensureFont(s.fontId).then(() => this.onIdle(), () => this.onIdle())
    const o = buildOptions(s, source)
    const frame = this.pipeline.converter.convert(source, o.convert)
    const nat = layoutFor(frame, o.render, 1)
    const kCss = Math.min(boxW / nat.width, boxH / nat.height)
    const k = Math.min(kCss * dpr, Math.sqrt(pixels / (nat.width * nat.height)), maxScaleFor(frame, o.render))
    if (this.worker && !o.render.transparentBg) {
      const copy = { cols: frame.cols, rows: frame.rows, glyph: frame.glyph.slice(), rgb: frame.rgb.slice(), lum: frame.lum.slice() }
      const id = this.nextId++
      this.busy = true
      // The status text reports the base grid, so it does not flicker while the columns follow the sound.
      const grid = o.render.baseGrid ?? frame
      this.meta = { id, kCss, k, cols: grid.cols, rows: grid.rows }
      const job: PreviewJob = { id, frame: copy, options: o.render, scale: k }
      this.worker.postMessage(job, [copy.glyph.buffer, copy.rgb.buffer, copy.lum.buffer])
      return true
    }
    // Transparent backgrounds need the canvas renderer (the software one always paints a background).
    const layout = this.pipeline.renderer.render(frame, o.render, k)
    const grid = o.render.baseGrid ?? frame
    this.onShown({ cssWidth: (layout.width * kCss) / k, cssHeight: (layout.height * kCss) / k, cols: grid.cols, rows: grid.rows })
    return true
  }

  dispose() {
    this.worker?.terminate()
    this.worker = null
    this.pipeline.dispose()
  }
}
