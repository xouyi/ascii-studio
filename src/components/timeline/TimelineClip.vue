<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { updateClip } from '../../composables/useAudioTimeline'
import type { AudioClipSpec } from '../../ascii/audio/types'
import ClipWaveform from './ClipWaveform.vue'
import { clearSnapGuide, guideFor } from './snapGuide'
import { dragFade, fadeHandlePx, formatTime, moveClip, trimLeft, trimRight } from './timelineMath'

// One block on an audio lane. Pointer drags (mouse, touch, pen) change the clip through updateClip, always computed
// from the values at drag start. Part under the pointer: body = move, left/right = trim, fade-in/fade-out = fades.
const props = defineProps<{
  clip: AudioClipSpec
  pps: number
  height: number
  selected: boolean
  /** Length of the clip's own audio (s), 0 when unknown. */
  audioLen: number
  /** Where the video's kept range starts on the ruler: the clip is drawn at origin + start. */
  origin: number
  /** Latest start (s, engine time) for the end of a move, and the earliest allowed start (minus the origin). */
  timelineEnd: number
  minStart: number
  visFrom: number
  visTo: number
  /** Snap targets (s) for this clip: everything except its own edges. */
  targets: () => number[]
}>()
const emit = defineEmits<{ select: [id: string]; drag: [active: boolean] }>()

const left = computed(() => (props.origin + props.clip.start) * props.pps)
const width = computed(() => Math.max(2, props.clip.duration * props.pps))
const fadeInPx = computed(() => fadeHandlePx(props.clip.fadeIn, props.pps, width.value))
const fadeOutPx = computed(() => fadeHandlePx(props.clip.fadeOut, props.pps, width.value))
const edgePx = computed(() => Math.min(12, Math.max(3, width.value / 3)))
// Fade handles sit inside the trim zones (never over them) and only show when the clip is wide enough for both.
const HANDLE = 14
const GAP = 2
const inset = computed(() => edgePx.value + GAP)
const showFades = computed(() => width.value >= 2 * (inset.value + HANDLE) + 6)
const maxHandle = computed(() => Math.max(inset.value, width.value - inset.value - HANDLE))
const fadeInX = computed(() => Math.min(maxHandle.value, inset.value + fadeInPx.value))
const fadeOutX = computed(() => Math.min(maxHandle.value, inset.value + fadeOutPx.value))
const label = computed(
  () => `${props.clip.name}, starts ${formatTime(props.origin + props.clip.start, 1)}, length ${formatTime(props.clip.duration, 1)}${props.clip.muted ? ', muted' : ''}`,
)

type Part = 'body' | 'left' | 'right' | 'fade-in' | 'fade-out'
interface Drag {
  part: Part
  pid: number
  x0: number
  moved: boolean
  lastX: number
  alt: boolean
  orig: AudioClipSpec
  el: HTMLElement
}
let drag: Drag | null = null
let raf = 0
/** The part being dragged once the drag really moves (drives the time label). */
const dragPart = ref<Part | null>(null)
const dragText = computed(() => {
  if (dragPart.value === 'body') return formatTime(props.origin + props.clip.start, 1)
  return dragPart.value === 'left' || dragPart.value === 'right' ? formatTime(props.clip.duration, 1) : ''
})
const SNAP_PX = 8
const START_PX = 3

function apply(d: Drag) {
  if (!d.moved && Math.abs(d.lastX - d.x0) < START_PX) return
  if (!d.moved) {
    d.moved = true
    dragPart.value = d.part
    emit('drag', true)
  }
  const dt = (d.lastX - d.x0) / props.pps
  const o = d.orig
  const tg = d.alt ? [] : props.targets()
  const opts = { targets: tg, threshold: d.alt ? 0 : SNAP_PX / props.pps, timelineEnd: props.timelineEnd, minStart: props.minStart }
  if (d.part === 'body') {
    const r = moveClip(o, dt, opts)
    updateClip(o.id, r)
    guideFor([r.start, r.start + o.duration], tg, props.origin)
  } else if (d.part === 'left') {
    const r = trimLeft(o, dt, opts)
    updateClip(o.id, r)
    guideFor([r.start], tg, props.origin)
  } else if (d.part === 'right') {
    const r = trimRight(o, dt, props.audioLen, opts)
    updateClip(o.id, r)
    guideFor([o.start + r.duration], tg, props.origin)
  } else if (d.part === 'fade-in') updateClip(o.id, { fadeIn: dragFade(o.fadeIn, dt, o.duration, 'in') })
  else updateClip(o.id, { fadeOut: dragFade(o.fadeOut, dt, o.duration, 'out') })
}
function frame() {
  raf = 0
  if (drag) apply(drag)
}
function finish(revert: boolean) {
  const d = drag
  if (!d) return
  drag = null
  if (raf) cancelAnimationFrame(raf)
  raf = 0
  window.removeEventListener('keydown', onEsc, true)
  dragPart.value = null
  clearSnapGuide()
  if (d.moved) {
    if (revert) {
      const o = d.orig
      updateClip(o.id, { start: o.start, offset: o.offset, duration: o.duration, fadeIn: o.fadeIn, fadeOut: o.fadeOut })
    }
    emit('drag', false)
  }
}

// Escape during a drag puts the values from its start back; the capture phase and stopPropagation keep the timeline's own Escape (deselect) out of it.
function onEsc(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !drag) return
  e.preventDefault()
  e.stopPropagation()
  const d = drag
  finish(true)
  try {
    if (d.el.hasPointerCapture?.(d.pid)) d.el.releasePointerCapture(d.pid)
  } catch {
    /* already released */
  }
}
function down(e: PointerEvent) {
  if (drag) return
  if (e.pointerType === 'mouse' && e.button !== 0) return
  const root = e.currentTarget as HTMLElement
  const part = ((e.target as HTMLElement).dataset?.part as Part | undefined) ?? 'body'
  emit('select', props.clip.id)
  root.focus({ preventScroll: true })
  try {
    root.setPointerCapture(e.pointerId)
  } catch {
    /* pointer already gone */
  }
  drag = { part, pid: e.pointerId, x0: e.clientX, moved: false, lastX: e.clientX, alt: e.altKey, orig: { ...props.clip }, el: root }
  window.addEventListener('keydown', onEsc, true)
  e.preventDefault()
}
function move(e: PointerEvent) {
  const d = drag
  if (!d || e.pointerId !== d.pid) return
  d.lastX = e.clientX
  d.alt = e.altKey
  if (!raf) raf = requestAnimationFrame(frame)
}
function up(e: PointerEvent) {
  const d = drag
  if (!d || e.pointerId !== d.pid) return
  d.lastX = e.clientX
  d.alt = e.altKey
  if (raf) cancelAnimationFrame(raf)
  raf = 0
  apply(d)
  release(e)
  finish(false)
}
function cancel(e: PointerEvent) {
  const d = drag
  if (!d || e.pointerId !== d.pid) return
  release(e)
  finish(true)
}
function release(e: PointerEvent) {
  const el = e.currentTarget as HTMLElement | null
  if (el?.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId)
}
// Capture lost without up/cancel (element removed, browser took the pointer): keep what the drag did so far.
function lost(e: PointerEvent) {
  if (drag && e.pointerId === drag.pid) finish(false)
}
onBeforeUnmount(() => finish(false))

function key(e: KeyboardEvent) {
  if (e.target !== e.currentTarget) return
  if (e.key === 'Enter') {
    e.preventDefault()
    emit('select', props.clip.id)
  }
}
</script>

<template>
  <div
    class="group/clip absolute top-1 touch-none select-none overflow-hidden rounded-md border text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
    :class="[
      selected ? 'z-[2] border-primary bg-accent' : 'border-border bg-secondary hover:border-muted-foreground',
      clip.muted ? 'opacity-50' : '',
    ]"
    :style="{ left: `${left}px`, width: `${width}px`, height: `${height - 8}px` }"
    role="button"
    tabindex="0"
    data-arrows
    :data-clip-id="clip.id"
    :aria-label="label"
    :aria-pressed="selected"
    @pointerdown="down"
    @pointermove="move"
    @pointerup="up"
    @pointercancel="cancel"
    @lostpointercapture="lost"
    @keydown="key"
  >
    <ClipWaveform
      class="text-chart-2"
      :source="clip.id"
      :from="clip.offset"
      :to="clip.offset + clip.duration"
      :width="width"
      :height="height - 10"
      :x="left"
      :vis-from="visFrom"
      :vis-to="visTo"
    />
    <svg class="pointer-events-none absolute inset-0 size-full" aria-hidden="true">
      <polygon v-if="fadeInPx > 1" class="fill-background/60" :points="`0,0 ${fadeInPx},0 0,${height - 10}`" />
      <polygon v-if="fadeOutPx > 1" class="fill-background/60" :points="`${width},0 ${width - fadeOutPx},0 ${width},${height - 10}`" />
    </svg>
    <span class="pointer-events-none absolute top-0 truncate text-[10px] leading-4 font-medium" :style="{ left: `${inset}px`, right: `${inset}px` }">{{ clip.name }}</span>
    <span
      v-if="dragText"
      class="pointer-events-none absolute left-1/2 top-1/2 z-[4] -translate-x-1/2 -translate-y-1/2 rounded bg-background/90 px-1.5 py-0.5 text-[10px] tabular-nums shadow-sm"
      aria-hidden="true"
    >
      {{ dragText }}
    </span>
    <div data-part="left" class="absolute inset-y-0 left-0 z-[3] cursor-ew-resize border-l-2 border-transparent hover:border-primary hover:bg-primary/25" :style="{ width: `${edgePx}px` }" />
    <div data-part="right" class="absolute inset-y-0 right-0 z-[3] cursor-ew-resize border-r-2 border-transparent hover:border-primary hover:bg-primary/25" :style="{ width: `${edgePx}px` }" />
    <template v-if="showFades">
      <div
        data-part="fade-in"
        title="Fade in"
        class="absolute bottom-0.5 z-[2] flex size-3.5 cursor-col-resize items-center justify-center rounded-full border-2 border-background bg-primary shadow-sm ring-1 ring-primary opacity-0 group-hover/clip:opacity-100 group-focus-visible/clip:opacity-100"
        :class="selected ? 'opacity-100' : ''"
        :style="{ left: `${fadeInX}px` }"
      />
      <div
        data-part="fade-out"
        title="Fade out"
        class="absolute bottom-0.5 z-[2] flex size-3.5 cursor-col-resize items-center justify-center rounded-full border-2 border-background bg-primary shadow-sm ring-1 ring-primary opacity-0 group-hover/clip:opacity-100 group-focus-visible/clip:opacity-100"
        :class="selected ? 'opacity-100' : ''"
        :style="{ right: `${fadeOutX}px` }"
      />
    </template>
  </div>
</template>
