<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, toRaw, watch } from 'vue'
import { ElfButton, ElfDropdownMenu, ElfDropdownMenuContent, ElfDropdownMenuItem, ElfDropdownMenuSeparator, ElfDropdownMenuTrigger, ElfImageCompare, ElfSlider, ElfToggle, ElfToggleGroup, ElfToggleGroupItem, ElfTooltip, ElfTooltipContent, ElfTooltipTrigger } from '@xouyi/elfui'
import { Camera, Check, ChevronDown, Crop, Link, Maximize, PersonStanding, Play, RotateCcw, Scan, Snowflake, SquareSplitHorizontal, Video, X } from '@lucide/vue'
import {
  CROP_HANDLES,
  cloneEdit,
  cropRect,
  drawRect,
  freeCropOf,
  minCropSize,
  moveRect,
  nudgeRect,
  panCrop,
  ratioCropAround,
  resizeRect,
  type CropHandle,
  type CropRatio,
  type CropSpec,
  type EditSpec,
  type Rect,
} from '../ascii/edit'
import SizeSelect from './SizeSelect.vue'
import PartBoxes from './PartBoxes.vue'
import { selectedPart } from '../composables/useCodePanel'
import TextBox from './TextBox.vue'
import PortalLayer from './PortalLayer.vue'
import * as handTracker from '../ascii/handTracker'
import { createPortal, stepPortal, type Pt, type Quad } from '../ascii/portal'
import { blendMask, drawMasked, drawPortal, type MaskMode } from '../ascii/portalDraw'
import * as segmenter from '../ascii/segmenter'
import { presetOf } from '../ascii/frames'
import { CameraRecorder, canRecordCamera, snapshot, stamp, type RecorderStop, type RecordSource } from '../ascii/cameraCapture'
import { savePhoto } from '../composables/useProjects'
import { thumbnailOf } from '../ascii/projects'
import { toast } from '@xouyi/elfui'
import { stampFinishTime } from '../ascii/finish'
import { PLAYING_PIXELS, PREVIEW_PIXELS, PreviewRenderer, type PreviewShown } from '../ascii/preview'
import type { Settings } from '../ascii/settings'
import type { FrameSource } from '../ascii/source'
import { isTyping, overlayOpen, takesArrows, takesLetters, takesSpace } from '../composables/keys'
import { busy, downloadPng, saveBlob, shareOpts } from '../composables/useExport'
import { baseName, copyText, downloadBlob, fileOf } from '../ascii/export'
import { shareUrlFor } from '../ascii/shareLink'
import { qrActive } from '../composables/useQr'
import { clearLookB, lookB, pinLookB } from '../composables/useCompareLook'
import { AudioPlayer } from '../ascii/audio/player'
import {
  audioSpec, clipPcm, editingTextRegion, effectiveRegionEnd, loopRange, originalPcm, previewSettings, playhead, previewMuted, previewVolume, shapedEnvelopes, timelineDuration, transport, transportHandlers,
} from '../composables/useAudioTimeline'

/** `source` is what is shown (cropped and trimmed); `base` is the file as loaded, which the edit controls work on. */
const props = defineProps<{ source: FrameSource; base: FrameSource; edit: EditSpec; settings: Settings; kiosk?: boolean }>()
const emit = defineEmits<{ info: [text: string]; shown: []; crop: [crop: CropSpec]; recorded: [file: File] }>()

const canvasEl = ref<HTMLCanvasElement>()
const originalEl = ref<HTMLCanvasElement>()
const boxEl = ref<HTMLDivElement>()
const stageEl = ref<HTMLDivElement>()
// kiosk (streamer mode, ?live=): the full-screen view from the start, never left and without the Fullscreen API.
const fullscreen = ref(!!props.kiosk)
/** The size line shown in the toolbar above the picture. */
const info = ref('')
const recording = ref(false)
const finishing = ref(false)
const playing = ref(false)
/** Compare mode: a draggable divider with the original on its left and the ASCII art on its right. */
const compare = ref(false)
/** While the O key is held the original covers the whole frame. */
const held = ref(false)
/** Divider position in percent, remembered between uses of compare mode. */
const divider = ref(50)
/** Full screen shows nothing but the art, so the divider only exists outside it. */
const comparing = computed(() => compare.value && !fullscreen.value)
/** What the left side of the divider shows: the original picture, or the same frame in the pinned look B. */
const compareMode = ref<'original' | 'b'>('original')
/** Look B needs a second render per frame, so it is off for live sources and QR codes (their frames are not ours to hold). */
const compareB = computed(() => comparing.value && compareMode.value === 'b' && !!lookB.value && !qrActive.value && !props.source.live)
const showOriginal = computed(() => comparing.value || held.value)
/** How much of the frame the original covers: all of it, up to the divider, or none. */
const split = computed(() => (held.value ? 100 : comparing.value ? divider.value : 0))
/** CSS size of the fitted frame both layers share. */
const frame = ref({ w: 0, h: 0 })
/** An animation export drives the playhead of the source; the user must not move it meanwhile. */
const exporting = computed(() => busy.value === 'video' || busy.value === 'gif')
/** Crop (and the timeline's trim, via transport.locked) stay put while anything is being exported or recorded. */
const locked = computed(() => busy.value !== null || recording.value)
/** Crop mode: the ratio bar is open and dragging the preview moves the crop. */
const cropMode = ref(false)
// A crop would cut the code: the toggle is gone while a QR code is open.
watch(qrActive, (v) => { if (v) cropMode.value = false })
const cropped = computed(() => cropRect(props.base.width, props.base.height, props.edit.crop))
const slackX = computed(() => props.base.width - cropped.value.w)
const slackY = computed(() => props.base.height - cropped.value.h)
const isFree = computed(() => props.edit.crop.ratio === 'free')
/**
 * Free crop being edited: the whole picture is shown with the rectangle over it. The rectangle is a
 * draft (`draft`) that only becomes the crop on Apply, so the picture never moves under the pointer.
 */
const freeEditing = computed(() => cropMode.value && isFree.value && !fullscreen.value && !comparing.value && !locked.value)
/** What the preview draws: the whole picture while a free crop is edited, otherwise the edited result. */
const shownSource = computed(() => (freeEditing.value ? props.base : props.source))
/** The source the canvas currently holds a frame of (the overlay waits until it is the whole picture). */
const frameSource = shallowRef<FrameSource | null>(null)
const overlayReady = computed(() => freeEditing.value && frameSource.value === props.base)
/** The draft rectangle as fractions of the picture. */
const draft = ref<Rect>({ x: 0, y: 0, w: 1, h: 1 })
const minSize = computed(() => minCropSize(props.base.width, props.base.height))
function committedRect(): Rect {
  const { width: bw, height: bh } = props.base
  const r = cropRect(bw, bh, props.edit.crop)
  return { x: r.x / bw, y: r.y / bh, w: r.w / bw, h: r.h / bh }
}
function draftCrop(): CropSpec {
  const d = draft.value
  return { ratio: 'free', x: d.x, y: d.y, w: d.w, h: d.h }
}
/** Pixel size of the crop (the draft while one is edited). */
const cropSize = computed(() => {
  const r = cropRect(props.base.width, props.base.height, freeEditing.value ? draftCrop() : props.edit.crop)
  return `${r.w} x ${r.h}`
})
/** Picks Original, Free or a size preset. Free starts from the crop there is now; a preset is its largest rectangle, centred on the free one when coming from Free. */
function chooseSize(v: string) {
  const cur = props.edit.crop
  if (v === cur.ratio) return
  const { width: bw, height: bh } = props.base
  if (v === 'free') {
    emit('crop', freeCropOf(bw, bh, cropRect(bw, bh, cur)))
  } else if (v === 'original') {
    emit('crop', { ratio: 'original', x: 0.5, y: 0.5 })
  } else if (presetOf(v)) {
    const ratio = v as Exclude<CropRatio, 'original' | 'free'>
    emit('crop', cur.ratio === 'free' ? ratioCropAround(bw, bh, ratio, freeEditing.value ? draft.value : committedRect()) : { ratio, x: cur.x, y: cur.y })
  }
}
const posX = computed({
  get: () => [Math.round(props.edit.crop.x * 100)],
  set: (v: number[]) => emit('crop', { ...props.edit.crop, x: (v[0] ?? 50) / 100 }),
})
const posY = computed({
  get: () => [Math.round(props.edit.crop.y * 100)],
  set: (v: number[]) => emit('crop', { ...props.edit.crop, y: (v[0] ?? 50) / 100 }),
})
function resetCrop() {
  emit('crop', { ratio: 'original', x: 0.5, y: 0.5 })
}
const canDrag = computed(() => cropMode.value && !isFree.value && !fullscreen.value && !comparing.value && !locked.value && (slackX.value > 0 || slackY.value > 0))
let drag: { id: number; x: number; y: number; crop: CropSpec } | null = null
function onPointerDown(e: PointerEvent) {
  if (!canDrag.value || e.button !== 0 || (e.target as Element).closest('button, [role=slider]') || frame.value.w < 1) return
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, crop: { ...props.edit.crop } }
  boxEl.value?.setPointerCapture(e.pointerId)
}
function onPointerMove(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.id) return
  // The picture follows the pointer, so the crop window moves the other way.
  const moved = panCrop(props.base.width, props.base.height, drag.crop, (e.clientX - drag.x) / frame.value.w, (e.clientY - drag.y) / frame.value.h)
  if (moved.x !== props.edit.crop.x || moved.y !== props.edit.crop.y) emit('crop', moved)
}
function onPointerUp(e: PointerEvent) {
  if (drag && e.pointerId === drag.id) drag = null
}

// ---- Free crop rectangle. Everything below only touches `draft` (never the picture or the edit).
const overlayEl = ref<HTMLDivElement>()
type Grab = CropHandle | 'move' | 'draw'
let gesture: { id: number; el: Element; mode: Grab; start: Rect; ax: number; ay: number; x0: number; y0: number; drawn: boolean } | null = null

function begin(e: PointerEvent, mode: Grab) {
  const box = overlayEl.value?.getBoundingClientRect()
  if (!freeEditing.value || gesture || e.button !== 0 || !box || box.width < 1 || box.height < 1) return
  const el = e.currentTarget as Element
  gesture = { id: e.pointerId, el, mode, start: draft.value, ax: (e.clientX - box.left) / box.width, ay: (e.clientY - box.top) / box.height, x0: e.clientX, y0: e.clientY, drawn: false }
  try {
    el.setPointerCapture(e.pointerId)
  } catch {
    /* the pointer is already gone */
  }
}
function onGestureMove(e: PointerEvent) {
  const g = gesture
  const box = overlayEl.value?.getBoundingClientRect()
  if (!g || e.pointerId !== g.id || !box || box.width < 1 || box.height < 1) return
  const nx = (e.clientX - box.left) / box.width
  const ny = (e.clientY - box.top) / box.height
  if (g.mode === 'draw') {
    // A plain click on the empty area must not replace the rectangle.
    if (!g.drawn && Math.hypot(e.clientX - g.x0, e.clientY - g.y0) < 4) return
    g.drawn = true
    draft.value = drawRect(g.ax, g.ay, nx, ny, minSize.value)
  } else if (g.mode === 'move') {
    draft.value = moveRect(g.start, nx - g.ax, ny - g.ay, minSize.value)
  } else {
    draft.value = resizeRect(g.start, g.mode, nx - g.ax, ny - g.ay, minSize.value)
  }
}
function endGesture() {
  const g = gesture
  gesture = null
  if (!g) return
  try {
    if (g.el.hasPointerCapture(g.id)) g.el.releasePointerCapture(g.id)
  } catch {
    /* already released */
  }
}
function onGestureEnd(e: PointerEvent) {
  if (gesture && e.pointerId === gesture.id) endGesture()
}
function onNudge(e: KeyboardEvent, target: CropHandle | 'move') {
  if (!e.key.startsWith('Arrow') || e.ctrlKey || e.metaKey || e.altKey) return
  e.preventDefault()
  draft.value = nudgeRect(draft.value, target, e.key, e.shiftKey ? 0.05 : 0.01, minSize.value)
}
function applyCrop() {
  if (!freeEditing.value) return
  const { width: bw, height: bh } = props.base
  const a = cropRect(bw, bh, draftCrop())
  const b = cropRect(bw, bh, props.edit.crop)
  if (a.x !== b.x || a.y !== b.y || a.w !== b.w || a.h !== b.h) emit('crop', freeCropOf(bw, bh, a))
  cropMode.value = false
}
function cancelCrop() {
  cropMode.value = false
}
/** The overlay text being edited while the playhead is inside it: its box shows on the preview (never in full screen, compare, crop or an export). */
const textBoxRegion = computed(() => {
  const r = editingTextRegion.value
  const t = transport.time.value
  const shown = !fullscreen.value && !showOriginal.value && !cropMode.value && !locked.value && !qrActive.value && frame.value.w > 0
  return r && r.mode === 'overlay' && shown && t >= r.start && t <= effectiveRegionEnd(r) ? r : null
})
/** The selected part's boxes of the code panel show on the preview (never in full screen, compare, crop or an export). */
const partBoxesShown = computed(() => selectedPart.value !== null && !!audioSpec.code?.on && !fullscreen.value && !comparing.value && !showOriginal.value && !cropMode.value && !locked.value && !qrActive.value && !props.source.live && frame.value.w > 0)
const pct = (v: number) => `${v * 100}%`
const rectStyle = computed(() => ({ left: pct(draft.value.x), top: pct(draft.value.y), width: pct(draft.value.w), height: pct(draft.value.h) }))
function handleStyle(h: CropHandle) {
  const d = draft.value
  const fx = h.includes('w') ? 0 : h.includes('e') ? 1 : 0.5
  const fy = h.includes('n') ? 0 : h.includes('s') ? 1 : 0.5
  return { left: pct(d.x + d.w * fx), top: pct(d.y + d.h * fy) }
}
const HANDLE_CURSOR: Record<CropHandle, string> = {
  nw: 'cursor-nwse-resize',
  se: 'cursor-nwse-resize',
  ne: 'cursor-nesw-resize',
  sw: 'cursor-nesw-resize',
  n: 'cursor-ns-resize',
  s: 'cursor-ns-resize',
  e: 'cursor-ew-resize',
  w: 'cursor-ew-resize',
}
const HANDLE_LABEL: Record<CropHandle, string> = {
  nw: 'Crop handle, top left',
  n: 'Crop handle, top',
  ne: 'Crop handle, top right',
  e: 'Crop handle, right',
  se: 'Crop handle, bottom right',
  s: 'Crop handle, bottom',
  sw: 'Crop handle, bottom left',
  w: 'Crop handle, left',
}
let preview: PreviewRenderer | null = null
let previewB: PreviewRenderer | null = null
let lastInfo = ''
let drawing: FrameSource | null = null
/** The canvas shows a frame changed by Audio FX; such a frame is no project thumbnail. */
let modulated = false
let lastUi = 0
let raf = 0
let unsub: (() => void) | null = null
let ro: ResizeObserver | null = null
const box = { w: 0, h: 0 }
/** CSS size of the last ASCII frame, so the original is shown with exactly the same fit. */
const shownCss = { w: 0, h: 0 }

function drawOriginal() {
  const c = originalEl.value
  if (!c) return
  const src = shownSource.value
  let w = shownCss.w
  let h = shownCss.h
  if (w < 1 || h < 1) {
    const k = Math.min(box.w / src.width, box.h / src.height)
    w = src.width * k
    h = src.height * k
  }
  const dpr = window.devicePixelRatio || 1
  const k = Math.min(dpr, Math.sqrt(PREVIEW_PIXELS / (w * h)))
  const pw = Math.max(1, Math.round(w * k))
  const ph = Math.max(1, Math.round(h * k))
  if (c.width !== pw || c.height !== ph) {
    c.width = pw
    c.height = ph
  }
  const ctx = c.getContext('2d')!
  ctx.clearRect(0, 0, pw, ph)
  ctx.imageSmoothingQuality = 'high'
  src.draw(ctx, pw, ph)
}

/** The look-B side: the same frame through a second renderer (own worker) into the left canvas. A busy worker drops this frame, so B only lags, never blocks. */
function setCompareMode(m: 'original' | 'b') {
  compareMode.value = m
  compare.value = true
}

function drawLookB() {
  const c = originalEl.value
  const look = lookB.value
  if (!c || !look) return
  if (!previewB) {
    previewB = new PreviewRenderer(c)
    previewB.onIdle = requestRender
  }
  const fast = props.source.isAnimated && props.source.playing
  previewB.draw(shownSource.value, stampFinishTime(look, props.source.isAnimated ? props.source.time : 0), box.w, box.h, window.devicePixelRatio || 1, fast ? PLAYING_PIXELS : PREVIEW_PIXELS)
}

function render() {
  raf = 0
  const canvas = canvasEl.value
  if (!canvas || !preview || box.w < 4 || box.h < 4) return
  // A playing clip is drawn with a smaller pixel budget (the worker's time scales with pixels);
  // paused, stills and settled changes get the full one.
  const fast = props.source.isAnimated && props.source.playing
  try {
    if (compareB.value && !held.value) drawLookB()
    else if (showOriginal.value) drawOriginal()
    // Held O hides the art completely, so there is nothing to draw behind the original.
    if (!held.value) {
      // `drawing` is what the frame now in flight shows; a dropped frame leaves it as it was.
      const before = drawing
      const resolved = previewSettings(props.settings, props.source.time)
      modulated = resolved !== props.settings
      // Finish overlays (grain, dust, ...) animate with the video's time; a still picture's are static.
      const look = stampFinishTime(resolved, props.source.isAnimated ? props.source.time : 0)
      drawing = shownSource.value
      if (!preview.draw(drawing, look, box.w, box.h, window.devicePixelRatio || 1, fast ? PLAYING_PIXELS : PREVIEW_PIXELS)) drawing = before
    }
  } catch (e) {
    console.error(e)
  }
  if (props.source.isAnimated) {
    // The play state does not need every video frame; about 12 updates a second is enough.
    const now = performance.now()
    if (now - lastUi > 80) {
      lastUi = now
      playing.value = props.source.playing
    }
    // Paused while this frame was being drawn: draw it again in full quality.
    if (fast && !props.source.playing) {
      playing.value = false
      requestRender()
    }
  }
}

function onShown(shown: PreviewShown) {
  const canvas = canvasEl.value
  if (!canvas) return
  shownCss.w = shown.cssWidth
  shownCss.h = shown.cssHeight
  if (frame.value.w !== shown.cssWidth || frame.value.h !== shown.cssHeight) frame.value = { w: shown.cssWidth, h: shown.cssHeight }
  frameSource.value = drawing
  if (portalOn.value) portalFrame()
  else if (maskOn.value) maskFrame()
  emit('shown')
  shownListeners.forEach((cb) => cb())
  const text = `${(drawing ?? props.source).width} x ${(drawing ?? props.source).height} px, ${shown.cols} x ${shown.rows} cells`
  if (text !== lastInfo) {
    lastInfo = text
    info.value = text
    emit('info', text)
  }
}

function requestRender() {
  if (!raf) raf = requestAnimationFrame(render)
}

function bind(source: FrameSource) {
  unsub?.()
  looping = false
  lastT = 0
  player.stop()
  unsub = source.subscribe(() => {
    requestRender()
    follow(source)
  })
  playing.value = source.playing
  syncTransport(source, true)
  requestRender()
  follow(source)
}

// ---- Sound. The <video> stays muted; the player plays the decoded video sound and every clip from one graph.
// Everything below runs on the source's own frame callbacks (no timers or loops) and does nothing without sound.
// The preview volume and mute live in the timeline store (its header has the controls and remembers them).
const player = new AudioPlayer()
player.clock = () => props.source.time
/** An export or a recording moves the playhead by itself; no sound meanwhile. */
const audioBlocked = computed(() => exporting.value || recording.value)
// Reads the store's two refs, writes only the player.
watch([previewVolume, previewMuted], () => player.setPreviewVolume(previewVolume.value, previewMuted.value), { immediate: true })
// Reads `locked`, writes only the store flag that tells the timeline to disable trimming and scrubbing.
watch(locked, (v) => (transport.locked.value = v), { immediate: true })
function pushContent() {
  player.setContent({ spec: toRaw(audioSpec), original: originalPcm.value, clips: clipPcm.value, duration: timelineDuration.value })
}
// Edits to the mix (these only read the store and write the player, nothing they watch).
watch(audioSpec, pushContent, { deep: true })
watch([originalPcm, clipPcm, timelineDuration], pushContent)
// The look follows the sound: redraw when the rules or the analysis change while paused.
watch(() => [audioSpec.reactive, audioSpec.lookRegions, audioSpec.fxRegions, audioSpec.textRegions, audioSpec.code], requestRender, { deep: true })
watch(shapedEnvelopes, requestRender)
watch(audioBlocked, (blocked) => {
  if (blocked) player.stop()
  else follow(props.source)
})

let lastTransport = 0
/** Mirrors the source's state into the shared transport: play state at once, the time at most ~15 times a second. */
function syncTransport(src: FrameSource, force = false) {
  const isPlaying = src.playing
  const now = performance.now()
  if (isPlaying !== transport.playing.value) {
    transport.playing.value = isPlaying
    force = true
  }
  if (force || now - lastTransport >= 66) {
    lastTransport = now
    const t = src.time
    if (t !== transport.time.value) transport.time.value = t
    if (t !== playhead.value) playhead.value = t
  }
}
/** Per source frame: transport, play state of the controls, and keeping the sound in step with the clock. */
function follow(src: FrameSource) {
  if (src !== props.source) return
  syncTransport(src)
  const isPlaying = src.playing
  if (isPlaying !== playing.value) playing.value = isPlaying
  if (!src.isAnimated || src.live || audioBlocked.value) return
  if (isPlaying) {
    if (loopJump(src)) return
    if (!player.wanted) player.start(src.time)
    else player.frame(src.time)
  } else if (player.wanted) {
    player.stop()
  }
}
// Loop range (preview only). `looping` is true from the jump until its seek has landed: frames that arrive meanwhile still
// report the old time (a video seeks asynchronously), so they must neither jump again nor resync the sound to it.
let looping = false
let lastT = 0
/**
 * While playing inside a loop range: at its end (or when the source wrapped by itself right after it) seeks back to its
 * start and restarts the sound there, as a normal seek while playing does. Never during an export or recording (`locked`).
 * Returns true when it took over this frame.
 */
function loopJump(src: FrameSource): boolean {
  const r = loopRange.value
  const t = src.time
  const prev = lastT
  lastT = t
  if (looping) return true
  if (!r || locked.value) return false
  const wrapped = t < prev - 0.5 && prev > r.end - 0.5
  if (t < r.end && !wrapped) return false
  looping = true
  lastT = r.start
  transport.time.value = r.start
  playhead.value = r.start
  void src.seek(r.start).then(() => {
    if (src !== props.source) return // bind() already reset the flag for the new source
    looping = false
    lastT = src.time
    if (src.playing && !audioBlocked.value && !locked.value) player.start(src.time)
    requestRender()
  }, () => {
    if (src === props.source) looping = false
  })
  return true
}
/** Moves the playhead (timeline editor, keyboard): same path as scrubbing the slider, and respects the export / recording lock. */
function seekTo(t: number) {
  const src = props.source
  if (!src.isAnimated || src.live || exporting.value || recording.value || !Number.isFinite(t)) return
  const target = Math.min(Math.max(0, t), src.duration)
  transport.time.value = target
  playhead.value = target
  lastT = target // a manual seek is not a wrap
  void src.seek(target).then(requestRender)
}
/** Browsers start audio only after a gesture; any pointer or key press lets a suspended context resume. */
const wake = () => player.resume()

// Full screen is an in-page overlay first, so it still works where the browser refuses the
// native Fullscreen API (embedded views, iOS); native full screen is requested on top of it.
function onFullscreenChange() {
  if (!document.fullscreenElement && !props.kiosk) fullscreen.value = false
}

async function toggleFullscreen() {
  if (props.kiosk) return
  fullscreen.value = !fullscreen.value
  try {
    if (fullscreen.value) await stageEl.value?.requestFullscreen?.()
    else if (document.fullscreenElement) await document.exitFullscreen()
  } catch {
    /* the overlay alone is enough */
  }
}

function togglePlay() {
  const src = props.source
  // A frozen camera delivers no frames, so the clip would have a hole.
  if (!src.isAnimated || exporting.value || recording.value) return
  if (src.playing) {
    src.pause()
    player.stop()
  } else {
    player.unlock()
    // Playing from outside the loop range starts at its beginning.
    const r = loopRange.value
    if (r && !locked.value && (src.time < r.start - 0.02 || src.time >= r.end - 0.02)) {
      transport.time.value = r.start
      playhead.value = r.start
      void src.seek(r.start)
    }
    lastT = src.time
    src.play()
  }
  playing.value = src.playing
  syncTransport(src, true)
  requestRender()
}

/** One frame back or forward: a source frame for GIFs, 1/30 s otherwise. Playback pauses. */
function step(dir: 1 | -1) {
  const src = props.source
  if (!src.isAnimated || src.live || exporting.value) return
  src.pause()
  player.stop() // frame stepping is silent
  let target: number
  const times = src.frameTimes
  const idx = src.frameId
  if (times && times.length && typeof idx === 'number') {
    target = times[Math.min(times.length - 1, Math.max(0, idx + dir))]!
  } else {
    target = Math.min(src.duration, Math.max(0, src.time + dir / 30))
  }
  playing.value = false
  transport.time.value = target
  playhead.value = target
  void src.seek(target).then(requestRender)
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && fullscreen.value) {
    void toggleFullscreen()
    return
  }
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target) || overlayOpen()) return
  if (freeEditing.value) {
    if (e.key === 'Escape') {
      cancelCrop()
      return
    }
    if (e.key === 'Enter' && (e.target === document.body || overlayEl.value?.contains(e.target as Node))) {
      e.preventDefault()
      applyCrop()
      return
    }
  }
  switch (e.key) {
    case ' ':
      if (takesSpace(e.target) || !props.source.isAnimated) return
      e.preventDefault()
      togglePlay()
      break
    case 'ArrowLeft':
    case 'ArrowRight':
      if (takesArrows(e.target) || !props.source.isAnimated || props.source.live) return
      e.preventDefault()
      step(e.key === 'ArrowRight' ? 1 : -1)
      break
    case 'f':
    case 'F':
      if (e.repeat || takesLetters(e.target)) return
      void toggleFullscreen()
      break
    case 'o':
    case 'O':
      if (takesLetters(e.target)) return
      held.value = true
      break
  }
}
function onKeyUp(e: KeyboardEvent) {
  if (e.key === 'o' || e.key === 'O') held.value = false
}
function onBlur() {
  held.value = false
}

onMounted(() => {
  void canRecordCamera().then((ok) => (canRecord.value = ok))
  document.addEventListener('fullscreenchange', onFullscreenChange)
  window.addEventListener('keydown', onKey)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onBlur)
  preview = new PreviewRenderer(canvasEl.value!)
  preview.onShown = onShown
  preview.onIdle = requestRender
  ro = new ResizeObserver((entries) => {
    const r = entries[0]!.contentRect
    box.w = r.width
    box.h = r.height
    requestRender()
  })
  ro.observe(boxEl.value!)
  window.addEventListener('pointerdown', wake, { capture: true, passive: true })
  window.addEventListener('keydown', wake, { capture: true, passive: true })
  transportHandlers.seek = seekTo
  transportHandlers.toggle = togglePlay
  pushContent()
  bind(props.source)
})

onBeforeUnmount(() => {
  endGesture()
  cancelRecording(true)
  setPortal(false)
  setMask(false)
  clearTimeout(flashTimer)
  document.removeEventListener('fullscreenchange', onFullscreenChange)
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('keyup', onKeyUp)
  window.removeEventListener('blur', onBlur)
  unsub?.()
  window.removeEventListener('pointerdown', wake, { capture: true })
  window.removeEventListener('keydown', wake, { capture: true })
  if (transportHandlers.seek === seekTo) delete transportHandlers.seek
  if (transportHandlers.toggle === togglePlay) delete transportHandlers.toggle
  transport.playing.value = false
  transport.locked.value = false
  player.dispose()
  ro?.disconnect()
  cancelAnimationFrame(raf)
  preview?.dispose()
  preview = null
  previewB?.dispose()
  previewB = null
})

watch(() => props.source, bind)
// Leaving look B (or closing the stage) frees its worker; the next B compare makes a new one.
watch(compareB, (on) => {
  if (!on) {
    previewB?.dispose()
    previewB = null
  }
  requestRender()
})
watch(lookB, requestRender)
// B belongs to the picture it was pinned on.
watch(() => props.base, () => {
  clearLookB()
  compareMode.value = 'original'
})
// Another source took over (a file was loaded, the camera was replaced): drop the recording.
watch(() => props.source, () => {
  cancelRecording(true)
  setPortal(false)
  setMask(false)
})
watch(() => props.settings, requestRender, { deep: true })
watch(showOriginal, requestRender)
// The picture under the overlay changed (crop editing started or ended): draw it, and start the
// rectangle from the crop there is. These write only `draft`, never what they watch.
watch(shownSource, requestRender)
watch([freeEditing, () => props.base], ([on]) => {
  endGesture()
  if (on) draft.value = committedRect()
})

// Camera: photo and recording. Both use what the stage shows (so a crop applies); a photo also keeps
// the whole camera frame and the crop as a project, a recording is the cropped picture.
const canRecord = ref(false)
const playLabel = computed(() => (props.source.live ? (playing.value ? 'Freeze' : 'Resume') : playing.value ? 'Pause' : 'Play'))
const recMs = ref(0)
const photoBusy = ref(false)
const flash = ref(false)
/** What Record captures: the camera picture, or the ASCII picture as shown. */
const recMode = ref<'original' | 'ascii'>('original')
let recAscii = false
const shownListeners = new Set<() => void>()
let recorder: CameraRecorder | null = null
let recToken = 0
let recStarting = false
let recTick = 0
let flashTimer = 0

// ---- Portal: the camera picture with a window between the hands that shows the ASCII art. Nothing here
// runs, and nothing is loaded, until the toggle is switched on.
const portalOn = ref(false)
const portalLoading = ref(false)
const portalLayer = ref<InstanceType<typeof PortalLayer>>()
const portalColor = ref('#fff')
const portalShown = computed(() => (portalOn.value || maskOn.value) && !showOriginal.value && !freeEditing.value)
let portalState = createPortal()
/** The window in normalized coordinates of the shown (cropped) picture; null while closed. */
let portalWin: Quad | null = null
let portalTips: Pt[] = []
let portalT = 0

/** Runs on every preview frame: looks for hands in the newest camera frame and redraws the layer. */
function portalFrame() {
  const video = (props.base as { video?: HTMLVideoElement }).video
  const now = performance.now()
  const hands = video ? handTracker.detect(video, now) : null
  if (hands) {
    const { width: bw, height: bh } = props.base
    const q = stepPortal(portalState, hands, (now - portalT) / 1000, bw / bh)
    portalT = now
    // Hand points are in the mirrored camera frame; the shown picture is the crop of it.
    const { x, y, w, h } = cropped.value
    const shown = (p: Pt): Pt => ({ x: (p.x * bw - x) / w, y: (p.y * bh - y) / h })
    portalWin = q && (q.map(shown) as Quad)
    portalTips = portalState.tips.map(shown)
  }
  portalLayer.value?.draw(portalWin, portalTips)
}

async function setPortal(on: boolean) {
  if (on) setMask(false)
  if (!on) {
    portalOn.value = false
    portalState = createPortal()
    portalWin = null
    portalTips = []
    handTracker.close()
    return
  }
  if (portalOn.value || portalLoading.value) return
  const src = props.source
  portalLoading.value = true
  try {
    await handTracker.load()
  } catch (e) {
    console.error(e)
    toast.error('The hand tracker could not be loaded.')
    return
  } finally {
    portalLoading.value = false
  }
  if (props.source !== src) return // closed meanwhile (the watcher already closed the tracker)
  portalColor.value = getComputedStyle(boxEl.value!).getPropertyValue('--elf-primary').trim() || '#fff'
  portalT = performance.now()
  portalOn.value = true
  requestRender()
}

// ---- Mask: the person (or the room) as ASCII, the rest as the normal camera picture. Nothing here runs,
// and nothing is loaded, until the toggle is switched on. Shares the Portal's layer and drawShown.
const maskOn = ref(false)
const maskLoading = ref(false)
const maskMode = ref<MaskMode>('person')
let maskData: segmenter.Mask | null = null
let maskT = 0

/** Runs on every preview frame: segments the newest camera frame, steadies the edge and redraws the layer. */
function maskFrame() {
  const video = (props.base as { video?: HTMLVideoElement }).video
  const now = performance.now()
  const m = video ? segmenter.segment(video, now) : null
  if (m) {
    // 0.036 s: about 60 % new at 30 fps. The edge flickers from frame to frame otherwise.
    if (maskData && maskData.width === m.width && maskData.height === m.height) blendMask(m.data, maskData.data, (now - maskT) / 1000, 0.036)
    maskData = m
    maskT = now
  }
  if (maskData) portalLayer.value?.drawMask(maskData, maskMode.value, cropped.value, props.base.width, props.base.height)
}

async function setMask(on: boolean) {
  if (!on) {
    maskOn.value = false
    maskData = null
    segmenter.close()
    return
  }
  if (maskOn.value || maskLoading.value) return
  setPortal(false)
  const src = props.source
  maskLoading.value = true
  try {
    await segmenter.load()
  } catch (e) {
    console.error(e)
    toast.error('The mask model could not be loaded.')
    return
  } finally {
    maskLoading.value = false
  }
  if (props.source !== src) return // closed meanwhile (the watcher already closed the segmenter)
  portalColor.value = getComputedStyle(boxEl.value!).getPropertyValue('--elf-primary').trim() || '#fff'
  maskT = performance.now()
  maskOn.value = true
  requestRender()
}

/** The picture as seen, for a photo or a recording: the ASCII canvas, with the camera around the window when Portal is on. */
function drawShown(ctx: CanvasRenderingContext2D, dw: number, dh: number) {
  // H.264 and the photo have no alpha: a transparent look is drawn on its background colour.
  ctx.fillStyle = props.settings.bgColor
  ctx.fillRect(0, 0, dw, dh)
  if (maskOn.value && maskData) drawMasked(ctx, dw, dh, props.source, maskData, maskMode.value, cropped.value, props.base.width, props.base.height, canvasEl.value!)
  else if (portalOn.value) drawPortal(ctx, dw, dh, props.source, portalWin, portalColor.value, canvasEl.value!)
  else ctx.drawImage(canvasEl.value!, 0, 0, dw, dh)
}

function portalPhoto(name: string): Promise<File | undefined> {
  const out = document.createElement('canvas')
  out.width = canvasEl.value!.width
  out.height = canvasEl.value!.height
  drawShown(out.getContext('2d')!, out.width, out.height)
  return new Promise((resolve) => out.toBlob((b) => (b ? (downloadBlob(b, name), resolve(fileOf(b, name))) : resolve(undefined)), 'image/png'))
}

function takePhoto() {
  const src = props.source
  if (!src.live || photoBusy.value || busy.value) return
  photoBusy.value = true
  void (async () => {
    try {
      // Through previewSettings, so a photo taken with Live mic on shows what is on screen.
      const settings = JSON.parse(JSON.stringify(previewSettings(props.settings, src.time))) as Settings
      const edit = cloneEdit(props.edit)
      // Everything that reads the picture starts in this one tick, so all three see the same frame.
      const when = new Date()
      const artName = `camera-ascii-${stamp(when)}.png`
      const art = (portalOn.value || maskOn.value) && canvasEl.value?.width ? portalPhoto(artName) : downloadPng(src, settings, { name: artName, quiet: true })
      const shot = snapshot(props.base, when)
      const thumb = canvasEl.value && !freeEditing.value ? thumbnailOf(canvasEl.value) : Promise.resolve(null)
      shutter()
      const file = await shot.file.catch(() => null)
      const downloaded = await art
      const saved = file ? await savePhoto(file, settings, edit, await thumb.catch(() => null)) : false
      if (downloaded && saved) toast.success('Photo downloaded and saved to Recent.', shareOpts(downloaded))
      else if (downloaded) toast.warning('Photo downloaded, but it could not be saved to Recent.', shareOpts(downloaded))
      else if (saved) toast.success('Photo saved to Recent.')
      else if (!file) toast.error('Could not take the photo.')
    } catch (e) {
      console.error(e)
      toast.error('Could not take the photo.')
    } finally {
      photoBusy.value = false
    }
  })()
}

/** The streamer-mode link for this look: the shared-look link with ?live= in front of the hash. */
async function copyLiveLink() {
  try {
    await copyText(shareUrlFor(props.settings).replace('#', `?live=${props.source.name === 'Screen' ? 'screen' : 'camera'}#`))
    toast.success('Live link copied.')
  } catch {
    toast.error('Could not copy the link.')
  }
}

function shutter() {
  clearTimeout(flashTimer)
  flash.value = true
  flashTimer = window.setTimeout(() => (flash.value = false), 120)
}

function stopTick() {
  clearInterval(recTick)
  recTick = 0
}

async function startRecording() {
  const src = props.source
  if (!src.live || recording.value || recStarting || finishing.value) return
  recStarting = true
  const token = ++recToken
  let early: RecorderStop | null = null
  try {
    // A frozen camera has no frames to record: recording unfreezes it.
    src.play()
    const canvas = canvasEl.value
    const ascii = recMode.value === 'ascii'
    if (ascii && (!canvas || !canvas.width || !canvas.height)) {
      toast.error('There is no picture to record yet.')
      return
    }
    const from: RecordSource = ascii
      ? {
          width: canvas!.width,
          height: canvas!.height,
          get playing() {
            return src.playing
          },
          get notice() {
            return src.notice
          },
          draw: drawShown,
          subscribe: (cb) => {
            shownListeners.add(cb)
            return () => shownListeners.delete(cb)
          },
        }
      : src
    const r = await CameraRecorder.start(from, { onAuto: (reason) => (recorder && token === recToken ? void stopRecording(reason) : (early = reason)) })
    if (!r) {
      canRecord.value = false
      toast.error('This browser cannot record video.')
      return
    }
    if (token !== recToken || props.source !== src) {
      r.cancel()
      return
    }
    recorder = r
    recAscii = ascii
    recording.value = true
    recMs.value = 0
    recTick = window.setInterval(() => (recMs.value = recorder?.elapsedMs ?? 0), 250)
    if (early) void stopRecording(early)
  } catch (e) {
    console.error(e)
    toast.error('Could not start the recording.')
  } finally {
    recStarting = false
  }
}

/** Ends the recording and opens it. `reason` is set when the recorder stopped by itself. */
async function stopRecording(reason?: RecorderStop) {
  const r = recorder
  if (!r || finishing.value) return
  finishing.value = true
  const token = recToken
  stopTick()
  try {
    const res = await r.finish()
    if (token !== recToken) return // another source took over meanwhile
    if (!res) {
      toast.info('The recording was too short to keep. Nothing was saved.')
      return
    }
    if (reason === 'limit') toast.info('Recording stopped at the 2 minute limit.')
    if (recAscii) {
      saveBlob(res.file, `${baseName()}.mp4`, 'Video downloaded.')
    } else emit('recorded', res.file)
  } catch (e) {
    if (token !== recToken) return
    console.error(e)
    toast.error('The recording failed.', { description: e instanceof Error ? e.message : undefined })
  } finally {
    if (token === recToken) {
      recorder = null
      recording.value = false
    }
    finishing.value = false
  }
}

/** Throws the recording away (nothing is saved) and releases the encoder. */
function cancelRecording(silent = false) {
  recToken++
  stopTick()
  const r = recorder
  recorder = null
  const was = recording.value || !!r
  recording.value = false
  r?.cancel()
  if (was && !silent) toast.info('Recording discarded.')
}

/** The canvas holding the ASCII picture; the app takes project thumbnails from it. */
// While a free crop is edited the canvas shows the whole picture, which is no project thumbnail.
defineExpose({ canvas: () => (freeEditing.value || modulated ? null : (canvasEl.value ?? null)) })

function fmt(t: number): string {
  const m = Math.floor(t / 60)
  const s = Math.floor(t % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}
</script>

<template>
  <div ref="stageEl" class="flex min-h-0 min-w-0 flex-1 flex-col gap-2 bg-background" :class="fullscreen ? 'fixed inset-0 z-40' : ''">
    <div v-if="!fullscreen" class="flex min-w-0 items-center gap-2">
      <span class="min-w-0 flex-1" />
      <!-- The tooltip trigger writes its own data-state on the toggle, so the pressed look comes from the refs, not data-[state=on]. -->
      <ElfTooltip v-if="!qrActive">
        <ElfTooltipTrigger as-child>
          <ElfToggle v-model="cropMode" class="size-8 px-0 max-lg:size-10" :class="cropMode ? 'bg-primary/15 text-primary ring-1 ring-primary/50 hover:bg-primary/20 hover:text-primary' : ''" aria-label="Crop">
            <Crop class="size-4" aria-hidden="true" />
          </ElfToggle>
        </ElfTooltipTrigger>
        <ElfTooltipContent>Crop</ElfTooltipContent>
      </ElfTooltip>
      <div class="flex items-center">
        <ElfTooltip>
          <ElfTooltipTrigger as-child>
            <ElfToggle v-model="compare" class="size-8 rounded-r-none px-0 max-lg:size-10" :class="compare ? 'bg-primary/15 text-primary ring-1 ring-primary/50 hover:bg-primary/20 hover:text-primary' : ''" :aria-label="compareMode === 'b' ? 'Compare with look B' : 'Compare with original'">
              <SquareSplitHorizontal class="size-4" aria-hidden="true" />
            </ElfToggle>
          </ElfTooltipTrigger>
          <ElfTooltipContent>{{ compareMode === 'b' ? 'Compare with look B' : 'Compare with original (hold O for original only)' }}</ElfTooltipContent>
        </ElfTooltip>
        <ElfDropdownMenu>
          <ElfTooltip>
            <ElfTooltipTrigger as-child>
              <ElfDropdownMenuTrigger as-child>
                <ElfButton variant="ghost" size="icon" class="h-8 w-5 rounded-l-none max-lg:h-10 max-lg:w-6" aria-label="Compare options">
                  <ChevronDown class="size-3.5" aria-hidden="true" />
                </ElfButton>
              </ElfDropdownMenuTrigger>
            </ElfTooltipTrigger>
            <ElfTooltipContent>Compare options</ElfTooltipContent>
          </ElfTooltip>
          <ElfDropdownMenuContent align="end">
            <ElfDropdownMenuItem @select="setCompareMode('original')">
              <Check class="size-4" :class="compareMode === 'original' ? '' : 'invisible'" aria-hidden="true" />
              Compare with original
            </ElfDropdownMenuItem>
            <ElfDropdownMenuItem :disabled="!lookB || qrActive || source.live" @select="setCompareMode('b')">
              <Check class="size-4" :class="compareMode === 'b' ? '' : 'invisible'" aria-hidden="true" />
              Compare with look B
            </ElfDropdownMenuItem>
            <ElfDropdownMenuSeparator />
            <ElfDropdownMenuItem @select="pinLookB(settings)">
              <span class="size-4" aria-hidden="true" />
              Pin current look as B
            </ElfDropdownMenuItem>
          </ElfDropdownMenuContent>
        </ElfDropdownMenu>
      </div>
      <ElfTooltip>
        <ElfTooltipTrigger as-child>
          <ElfButton variant="ghost" size="icon" class="size-8 max-lg:size-10" aria-label="Full screen" @click="toggleFullscreen">
            <Maximize class="size-4" aria-hidden="true" />
          </ElfButton>
        </ElfTooltipTrigger>
        <ElfTooltipContent>Full screen (F, Esc to exit)</ElfTooltipContent>
      </ElfTooltip>
    </div>
    <div v-if="cropMode && !fullscreen" class="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-primary bg-card px-3 py-2" role="group" aria-label="Crop">
      <span class="flex items-center gap-1.5 text-sm font-medium">
        <Crop class="size-4" aria-hidden="true" />
        Crop
      </span>
      <div class="min-w-0 w-64 max-sm:w-full">
        <SizeSelect label="Size" :value="edit.crop.ratio" :disabled="locked" @change="chooseSize" />
      </div>
      <template v-if="edit.crop.ratio !== 'original'">
        <template v-if="!isFree">
          <label class="flex items-center gap-1.5 text-xs text-muted-foreground max-sm:w-full">X<span class="w-24 max-sm:flex-1"><ElfSlider v-model="posX" :min="0" :max="100" :step="1" size="sm" aria-label="Crop position horizontal" :disabled="locked || slackX <= 0" /></span></label>
          <label class="flex items-center gap-1.5 text-xs text-muted-foreground max-sm:w-full">Y<span class="w-24 max-sm:flex-1"><ElfSlider v-model="posY" :min="0" :max="100" :step="1" size="sm" aria-label="Crop position vertical" :disabled="locked || slackY <= 0" /></span></label>
        </template>
        <ElfTooltip>
          <ElfTooltipTrigger as-child>
            <ElfButton variant="outline" size="icon" aria-label="Reset crop" :disabled="locked" @click="resetCrop">
              <RotateCcw class="size-4" aria-hidden="true" />
            </ElfButton>
          </ElfTooltipTrigger>
          <ElfTooltipContent>Reset crop</ElfTooltipContent>
        </ElfTooltip>
      </template>
      <span class="text-xs text-muted-foreground tabular-nums" aria-label="Crop size">{{ cropSize }}</span>
      <span class="ml-auto flex items-center gap-2 max-lg:[&_button]:h-10">
        <template v-if="freeEditing">
          <ElfButton size="sm" variant="outline" @click="cancelCrop">Cancel</ElfButton>
          <ElfButton size="sm" variant="secondary" @click="applyCrop">Apply</ElfButton>
        </template>
        <ElfButton v-else size="sm" variant="secondary" @click="cropMode = false">Done</ElfButton>
      </span>
    </div>
    <div
      ref="boxEl"
      class="group relative w-full overflow-hidden"
      :class="[fullscreen ? 'min-h-0 flex-1' : 'max-lg:aspect-[var(--ar)] max-lg:max-h-[36dvh] lg:flex-1', canDrag ? 'cursor-move touch-none' : '']"
      @dblclick="!fullscreen && toggleFullscreen()"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      :style="[{ '--ar': `${shownSource.width} / ${shownSource.height}` }, fullscreen && !settings.transparentBg ? { background: settings.bgColor } : undefined]"
    >
      <!-- Always the same frame, so the canvases never move: outside compare mode the divider
           sits at one edge and its handle is hidden. -->
      <ElfImageCompare
        :model-value="split"
        :ratio="frame.h > 0 ? frame.w / frame.h : source.width / source.height"
        hide-labels
        label="Original and ASCII divider"
        class="absolute inset-0 m-auto border-0 bg-transparent"
        :class="[fullscreen ? 'rounded-none' : 'rounded-xl', comparing ? '' : '[&_[data-slot=image-compare-divider]]:hidden [&_[data-slot=image-compare-slider]]:hidden']"
        :style="{ width: `${frame.w}px`, height: `${frame.h}px` }"
        @update:model-value="divider = $event"
      >
        <template #before>
          <canvas ref="originalEl" class="block size-full bg-card" role="img" aria-label="Original frame" />
        </template>
        <template #after>
          <canvas ref="canvasEl" class="block size-full" role="img" aria-label="ASCII preview" />
        </template>
      </ElfImageCompare>
      <div v-if="comparing" class="pointer-events-none absolute inset-0 m-auto flex items-start justify-between p-2 text-[11px] font-medium" :style="{ width: `${frame.w}px`, height: `${frame.h}px` }" aria-hidden="true">
        <span class="rounded bg-background/70 px-1.5 py-0.5 text-foreground">{{ compareB ? 'B' : 'Original' }}</span>
        <span v-if="compareMode === 'b'" class="rounded bg-background/70 px-1.5 py-0.5 text-foreground">Now</span>
      </div>
      <!-- Decorative size chip: only while a pointer hovers the preview (not on touch devices, not in full screen). -->
      <span
        v-if="!fullscreen && info"
        class="pointer-events-none absolute bottom-2 left-2 hidden rounded bg-background/70 px-1.5 py-0.5 text-[11px] text-muted-foreground tabular-nums opacity-0 transition-opacity motion-reduce:transition-none [@media(hover:hover)]:block [@media(hover:hover)]:group-hover:opacity-100"
        aria-hidden="true"
      >{{ info }}</span>
      <div
        v-if="overlayReady"
        ref="overlayEl"
        class="absolute inset-0 m-auto cursor-crosshair touch-none select-none"
        :style="{ width: `${frame.w}px`, height: `${frame.h}px` }"
        role="group"
        aria-label="Crop area"
        @pointerdown="begin($event, 'draw')"
        @pointermove="onGestureMove"
        @pointerup="onGestureEnd"
        @pointercancel="onGestureEnd"
        @lostpointercapture="onGestureEnd"
        @dblclick.stop
      >
        <div class="pointer-events-none absolute inset-x-0 top-0 bg-background/60" :style="{ height: pct(draft.y) }" />
        <div class="pointer-events-none absolute inset-x-0 bottom-0 bg-background/60" :style="{ height: pct(1 - draft.y - draft.h) }" />
        <div class="pointer-events-none absolute left-0 bg-background/60" :style="{ top: pct(draft.y), height: pct(draft.h), width: pct(draft.x) }" />
        <div class="pointer-events-none absolute right-0 bg-background/60" :style="{ top: pct(draft.y), height: pct(draft.h), width: pct(1 - draft.x - draft.w) }" />
        <div
          class="absolute cursor-move border-2 border-primary outline-none focus-visible:ring-2 focus-visible:ring-ring"
          :style="rectStyle"
          tabindex="0"
          data-arrows
          role="group"
          aria-label="Crop rectangle"
          @pointerdown.stop="begin($event, 'move')"
          @keydown="onNudge($event, 'move')"
        />
        <button
          v-for="h in CROP_HANDLES"
          :key="h"
          type="button"
          class="group absolute grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center outline-none"
          :class="HANDLE_CURSOR[h]"
          :style="handleStyle(h)"
          data-arrows
          :aria-label="HANDLE_LABEL[h]"
          @pointerdown.stop="begin($event, h)"
          @keydown="onNudge($event, h)"
        >
          <span class="size-2.5 rounded-xs border border-background bg-primary group-focus-visible:ring-2 group-focus-visible:ring-ring" />
        </button>
      </div>
      <PortalLayer v-if="portalShown" ref="portalLayer" :source="source" :w="frame.w" :h="frame.h" :color="portalColor" />
      <PartBoxes v-if="partBoxesShown" :w="frame.w" :h="frame.h" />
      <TextBox v-if="textBoxRegion" :region="textBoxRegion" :w="frame.w" :h="frame.h" />
      <div v-if="!fullscreen" class="pointer-events-none absolute inset-0 m-auto rounded-xl border border-border" :style="{ width: `${frame.w}px`, height: `${frame.h}px` }" aria-hidden="true" />
      <div class="pointer-events-none absolute inset-0 bg-foreground/25 transition-opacity duration-150 motion-reduce:hidden" :class="flash ? 'opacity-100' : 'opacity-0'" aria-hidden="true" />
    </div>

    <!-- Only the camera has controls here: video, GIF and demo are played, scrubbed and trimmed in the timeline panel. -->
    <div v-if="source.live && !fullscreen" class="flex flex-wrap items-center gap-2 max-lg:[&_button]:min-h-10 max-lg:[&_button]:min-w-10">
      <ElfTooltip>
        <ElfTooltipTrigger as-child>
          <ElfButton variant="outline" size="icon" :aria-label="playLabel" :disabled="exporting || recording" @click="togglePlay">
            <Snowflake v-if="playing" class="size-4" aria-hidden="true" />
            <Play v-else class="size-4" aria-hidden="true" />
          </ElfButton>
        </ElfTooltipTrigger>
        <ElfTooltipContent>{{ playLabel }} (Space)</ElfTooltipContent>
      </ElfTooltip>
      <ElfButton v-if="source.name !== 'Screen'" variant="outline" :class="portalOn ? 'bg-primary/15 text-primary ring-1 ring-primary/50 hover:bg-primary/20 hover:text-primary' : ''" :aria-pressed="portalOn" :loading="portalLoading" :disabled="maskLoading" @click="setPortal(!portalOn)">
        <Scan class="size-4" aria-hidden="true" />
        Portal
      </ElfButton>
      <ElfButton v-if="source.name !== 'Screen'" variant="outline" :class="maskOn ? 'bg-primary/15 text-primary ring-1 ring-primary/50 hover:bg-primary/20 hover:text-primary' : ''" :aria-pressed="maskOn" :loading="maskLoading" :disabled="portalLoading" @click="setMask(!maskOn)">
        <PersonStanding class="size-4" aria-hidden="true" />
        Mask
      </ElfButton>
      <ElfToggleGroup v-if="maskOn" :model-value="maskMode" type="single" variant="outline" size="sm" joined aria-label="Mask" @update:model-value="(v) => (maskMode = (v as MaskMode) ?? maskMode)">
        <ElfToggleGroupItem value="person">Person</ElfToggleGroupItem>
        <ElfToggleGroupItem value="background">Background</ElfToggleGroupItem>
      </ElfToggleGroup>
      <ElfButton variant="outline" @click="copyLiveLink">
        <Link class="size-4" aria-hidden="true" />
        Copy live link
      </ElfButton>
      <ElfButton :disabled="photoBusy || busy !== null" @click="takePhoto">
        <Camera class="size-4" aria-hidden="true" />
        Take photo
      </ElfButton>
      <template v-if="canRecord">
        <ElfToggleGroup :model-value="recMode" type="single" variant="outline" size="sm" joined aria-label="Record" :disabled="recording" @update:model-value="(v) => (recMode = (v as typeof recMode) ?? recMode)">
          <ElfToggleGroupItem value="original">Original</ElfToggleGroupItem>
          <ElfToggleGroupItem value="ascii">ASCII</ElfToggleGroupItem>
        </ElfToggleGroup>
        <ElfButton v-if="!recording" variant="outline" :disabled="busy !== null" @click="startRecording">
          <Video class="size-4" aria-hidden="true" />
          Record
        </ElfButton>
        <template v-else>
          <ElfButton variant="outline" :loading="finishing" @click="stopRecording()">
            <span class="size-2 rounded-full bg-destructive motion-safe:animate-pulse" aria-hidden="true" />
            Stop
            <span class="text-destructive-text tabular-nums">{{ fmt(recMs / 1000) }}</span>
          </ElfButton>
          <ElfTooltip>
            <ElfTooltipTrigger as-child>
              <ElfButton variant="ghost" size="icon" aria-label="Discard recording" :disabled="finishing" @click="cancelRecording()">
                <X class="size-4" aria-hidden="true" />
              </ElfButton>
            </ElfTooltipTrigger>
            <ElfTooltipContent>Discard recording</ElfTooltipContent>
          </ElfTooltip>
          <span class="sr-only" role="status">Recording</span>
        </template>
      </template>
    </div>
  </div>
</template>
