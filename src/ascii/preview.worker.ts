/// <reference lib="webworker" />
// Draws preview frames off the main thread: converted cells in, ImageBitmap out.

import { Renderer, type RenderOptions } from './render'
import type { AsciiFrame } from './convert'
import { finishToBitmap } from './finish'
import { ensureFamily } from './fonts'

export interface PreviewJob {
  id: number
  frame: Pick<AsciiFrame, 'cols' | 'rows' | 'glyph' | 'rgb' | 'lum'>
  options: RenderOptions
  scale: number
}

export type PreviewReply = { id: number; bitmap: ImageBitmap; width: number; height: number } | { id: number; error: string }

let renderer: Renderer | null = null

self.onmessage = async (e: MessageEvent<PreviewJob>) => {
  const { id, frame, options, scale } = e.data
  const port = self as unknown as Worker
  try {
    await ensureFamily(options.fontFamily) // before any measuring; throws where the worker has no font support, and the page then draws itself
    renderer ??= new Renderer(new OffscreenCanvas(2, 2) as unknown as HTMLCanvasElement)
    // Finish overlays are drawn here on a canvas and handed over as a bitmap, so the picture is not read back.
    const { finish, ...plain } = options
    const { data, width, height } = renderer.renderPixels(frame, finish ? plain : options, scale)
    // The renderer reuses `data`; the bitmap is made before the next job can start (one in flight).
    const bitmap = finish
      ? finishToBitmap(data, width, height, finish)
      : await createImageBitmap(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, width, height))
    port.postMessage({ id, bitmap, width, height } satisfies PreviewReply, [bitmap])
  } catch (err) {
    port.postMessage({ id, error: err instanceof Error ? err.message : String(err) } satisfies PreviewReply)
  }
}
