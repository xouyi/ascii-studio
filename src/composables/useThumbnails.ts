import { onBeforeUnmount, watch, type Directive } from 'vue'
import { rowsFor } from '../ascii/convert'
import { AsciiPipeline } from '../ascii/pipeline'
import { presetSettings, type Preset, type Settings } from '../ascii/settings'
import { createDemoSource, type FrameSource } from '../ascii/source'

/**
 * Look thumbnails for the Presets tab. One pipeline per look id lives in this module (opening the tab again reuses
 * their glyph atlases); only canvases that are on screen are drawn, in slices of a few milliseconds per animation
 * frame, from one small snapshot of the source; a canvas whose look and source frame did not change is left alone.
 * No timers run while nothing changes: animated sources refresh through their frame callbacks, at most every
 * REFRESH_MS, and only while the tab is open.
 */

const pool = new Map<string, AsciiPipeline>()
const snapshotCanvas = document.createElement('canvas')

function pipelineFor(id: string): AsciiPipeline {
  let p = pool.get(id)
  if (!p) {
    p = new AsciiPipeline(document.createElement('canvas'))
    pool.set(id, p)
  }
  return p
}
function prunePool(keep: Set<string>) {
  for (const [id, p] of pool) {
    if (keep.has(id)) continue
    p.dispose()
    pool.delete(id)
  }
}

const THUMB_COLS = 56
const THUMB_WIDTH = 220
const REFRESH_MS = 1500
const SLICE_MS = 5

const TARGET_LUMA = 0.4
const MIN_GAMMA = 0.4

/**
 * Thumbnails only: a dark source makes every look nearly black, so the small snapshot is lifted with a gamma
 * that brings its mean luma towards TARGET_LUMA. Sources already at or above it are untouched.
 */
function liftDark(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const img = ctx.getImageData(0, 0, w, h)
  const d = img.data
  let sum = 0
  let n = 0
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue
    sum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255
    n++
  }
  if (!n) return
  const mean = sum / n
  if (mean >= TARGET_LUMA) return
  const gamma = Math.max(MIN_GAMMA, Math.log(TARGET_LUMA) / Math.log(Math.max(mean, 0.01)))
  const lut = new Uint8ClampedArray(256)
  for (let v = 0; v < 256; v++) lut[v] = Math.round(255 * (v / 255) ** gamma)
  for (let i = 0; i < d.length; i += 4) {
    d[i] = lut[d[i]]
    d[i + 1] = lut[d[i + 1]]
    d[i + 2] = lut[d[i + 2]]
  }
  ctx.putImageData(img, 0, 0)
}

/** Reads the source frame once at thumbnail grid size; every thumbnail converts from this small canvas. */
function takeSnapshot(src: FrameSource, look: Settings, pipeline: AsciiPipeline): FrameSource {
  const o = pipeline.options(look)
  const cols = Math.max(1, Math.round(o.convert.cols))
  const rows = rowsFor(cols, src.width, src.height, o.convert.charAspect)
  const canvas = snapshotCanvas
  canvas.width = cols
  canvas.height = rows
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  src.draw(ctx, cols, rows)
  liftDark(ctx, cols, rows)
  return {
    width: src.width,
    height: src.height,
    draw: (target, dw, dh) => target.drawImage(canvas, 0, 0, dw, dh),
  } as FrameSource
}

interface Opts {
  source: () => FrameSource | null
  settings: () => Settings
  looks: () => Preset[]
}

export function useThumbnails(opts: Opts) {
  interface Entry {
    look: string
    /** What was last drawn here (empty = nothing yet). */
    key: string
  }
  const canvases = new Map<HTMLCanvasElement, Entry>()
  const visible = new Set<HTMLCanvasElement>()
  let io: IntersectionObserver | null = null
  let demo: FrameSource | null = null
  let raf = 0
  let refreshTimer = 0
  let lastRefresh = 0
  /** Changes when the source or its frame changes: part of every thumbnail's key. */
  let sourceVersion = 0
  let frameStamp = 0
  let snapshot: FrameSource | null = null
  let snapshotKey = ''
  let gone = false

  function current(): FrameSource {
    const s = opts.source()
    if (s) return s
    demo ??= createDemoSource()
    return demo
  }

  function lookFor(p: Preset): Settings {
    return { ...presetSettings(p, opts.settings()), cols: THUMB_COLS }
  }

  function pump() {
    raf = 0
    if (gone) return
    const started = performance.now()
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const presets = new Map(opts.looks().map((p) => [p.id, p]))
    const stamp = `${sourceVersion}:${frameStamp}`
    // Stale canvases that are on screen, grouped by look (a look drawn twice is rendered once).
    const stale = new Map<string, { look: Settings; key: string; els: HTMLCanvasElement[] }>()
    for (const [el, entry] of canvases) {
      if (!visible.has(el)) continue
      const p = presets.get(entry.look)
      if (!p) continue
      let g = stale.get(entry.look)
      if (!g) {
        const look = lookFor(p)
        g = { look, key: `${stamp}|${JSON.stringify(look)}`, els: [] }
        stale.set(entry.look, g)
      }
      if (entry.key !== g.key) g.els.push(el)
    }
    let more = false
    let drawn = 0
    for (const [id, g] of stale) {
      if (!g.els.length) continue
      if (drawn > 0 && performance.now() - started > SLICE_MS) {
        more = true
        break
      }
      try {
        const pipeline = pipelineFor(id)
        const wantSnap = `${stamp}|${g.look.fontId}`
        if (!snapshot || snapshotKey !== wantSnap) {
          snapshot = takeSnapshot(current(), g.look, pipeline)
          snapshotKey = wantSnap
        }
        const layout = pipeline.process(snapshot, g.look, (natural) => (THUMB_WIDTH * dpr) / natural.width)
        for (const el of g.els) {
          if (el.width !== layout.width || el.height !== layout.height) {
            el.width = layout.width
            el.height = layout.height
          }
          el.getContext('2d')?.drawImage(pipeline.canvas, 0, 0)
          const entry = canvases.get(el)
          if (entry) entry.key = g.key
        }
      } catch (e) {
        console.error(e)
        for (const el of g.els) {
          const entry = canvases.get(el)
          if (entry) entry.key = g.key // do not retry a failing look every frame
        }
      }
      drawn++
    }
    if (more) raf = requestAnimationFrame(pump)
  }

  function schedule() {
    if (!raf && !gone) raf = requestAnimationFrame(pump)
  }

  /** Call when the set of looks changed (a user preset was added or removed). */
  function refresh() {
    prunePool(new Set(opts.looks().map((p) => p.id)))
    schedule()
  }

  function observer(): IntersectionObserver | null {
    if (io || typeof IntersectionObserver === 'undefined') return io
    io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const el = e.target as HTMLCanvasElement
        if (e.isIntersecting) visible.add(el)
        else visible.delete(el)
      }
      schedule()
    })
    return io
  }

  const vThumb: Directive<HTMLCanvasElement, string> = {
    mounted(el, b) {
      canvases.set(el, { look: b.value, key: '' })
      // The palette shows before the first draw.
      const p = opts.looks().find((x) => x.id === b.value)
      const ctx = el.getContext('2d')
      if (p && ctx) {
        ctx.fillStyle = presetSettings(p, opts.settings()).bgColor
        ctx.fillRect(0, 0, el.width, el.height)
      }
      const o = observer()
      if (o) o.observe(el)
      else visible.add(el)
      schedule()
    },
    updated(el, b) {
      const e = canvases.get(el)
      if (e && e.look !== b.value) {
        e.look = b.value
        e.key = ''
        schedule()
      }
    },
    unmounted(el) {
      canvases.delete(el)
      visible.delete(el)
      io?.unobserve(el)
    },
  }

  /** Animated sources move on: redraw the visible thumbnails now and then (frame callbacks, throttled, one trailing redraw). */
  function onFrame() {
    const wait = REFRESH_MS - (performance.now() - lastRefresh)
    if (wait <= 0) {
      lastRefresh = performance.now()
      frameStamp++
      schedule()
    } else if (!refreshTimer) {
      refreshTimer = window.setTimeout(() => {
        refreshTimer = 0
        onFrame()
      }, wait)
    }
  }

  // Reads the source prop, writes only plain variables (and the subscription); nothing reactive.
  watch(
    opts.source,
    (src, _old, onCleanup) => {
      sourceVersion++
      snapshot = null
      let off: (() => void) | null = null
      if (src?.isAnimated) off = src.subscribe(onFrame)
      onCleanup(() => {
        off?.()
        clearTimeout(refreshTimer)
        refreshTimer = 0
      })
      schedule()
    },
    { immediate: true },
  )
  // The kept settings a look inherits (font, custom characters, edge strength, custom palette stops) change its thumbnail.
  watch(
    () => {
      const s = opts.settings()
      return [s.fontId, s.customChars, s.edgeStrength, s.paletteDark, s.paletteMid, s.paletteLight].join('|')
    },
    schedule,
  )

  onBeforeUnmount(() => {
    gone = true
    cancelAnimationFrame(raf)
    clearTimeout(refreshTimer)
    io?.disconnect()
    io = null
    canvases.clear()
    visible.clear()
    snapshot = null
    demo?.dispose()
  })

  return { vThumb, refresh }
}
