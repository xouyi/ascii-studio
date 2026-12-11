<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { MAX_STILL_LENGTH, MIN_STILL_LENGTH } from '../../ascii/audio/clips'
import { sequenceActions } from '../../composables/useSequence'
import { stillState, transport } from '../../composables/useAudioTimeline'
import { requestThumbs } from './clipThumbs'
import ThumbStrip from './ThumbStrip.vue'
import { clearSnapGuide, guideFor } from './snapGuide'
import { formatTime, snapValue } from './timelineMath'

// The picture of a still on the "Picture" track: one block from 0 to the length, labelled with the file name. Dragging
// its right edge (pointer or arrow keys) sets the length by hand (transport.setStillLength); double-click goes back to
// "follows the audio". Drag maths are computed from the values at drag start.
const props = defineProps<{
  pps: number
  /** The length in seconds. */
  length: number
  label: string
  selected: boolean
  locked: boolean
  height: number
  /** Snap targets (s): the edges of the audio clips. */
  targets: () => number[]
}>()
const emit = defineEmits<{ select: []; drag: [active: boolean] }>()

interface Drag {
  pid: number
  el: HTMLElement
  x0: number
  lastX: number
  alt: boolean
  moved: boolean
  orig: { length: number; manual: number | null }
}
let drag: Drag | null = null
let raf = 0
const dragging = ref(false)
const SNAP_PX = 8
const START_PX = 3

const thumbs = computed(() => {
  void props.label
  const f = sequenceActions.fileOf(null)
  return f ? requestThumbs(f, 'image', 0) : null
})
const width = computed(() => Math.max(2, props.length * props.pps))
const grab = computed(() => Math.max(8, Math.min(24, width.value / 2)))
const lengthText = computed(() => formatTime(props.length, 1))
const clampLen = (v: number) => Math.min(MAX_STILL_LENGTH, Math.max(MIN_STILL_LENGTH, v))

function apply(d: Drag) {
  if (!d.moved && Math.abs(d.lastX - d.x0) < START_PX) return
  if (!d.moved) {
    d.moved = true
    dragging.value = true
    emit('drag', true)
  }
  let end = d.orig.length + (d.lastX - d.x0) / props.pps
  const thr = d.alt ? 0 : SNAP_PX / props.pps
  const tg = thr > 0 ? props.targets() : []
  if (thr > 0) {
    const s = snapValue(end, tg, thr)
    if (s !== null) end = s
  }
  const len = clampLen(end)
  transport.setStillLength(len)
  guideFor([len], tg)
}
function finish(revert: boolean) {
  const d = drag
  if (!d) return
  drag = null
  if (raf) cancelAnimationFrame(raf)
  raf = 0
  window.removeEventListener('keydown', onEsc, true)
  clearSnapGuide()
  if (d.moved) {
    if (revert) transport.setStillLength(d.orig.manual)
    dragging.value = false
    emit('drag', false)
  }
}
function release(d: Drag, pid: number) {
  try {
    if (d.el.hasPointerCapture?.(pid)) d.el.releasePointerCapture(pid)
  } catch {
    /* already released */
  }
}

function down(e: PointerEvent) {
  emit('select')
  if (drag || props.locked || (e.pointerType === 'mouse' && e.button !== 0)) return
  const el = e.currentTarget as HTMLElement
  el.focus({ preventScroll: true })
  try {
    el.setPointerCapture(e.pointerId)
  } catch {
    /* pointer already gone */
  }
  drag = { pid: e.pointerId, el, x0: e.clientX, lastX: e.clientX, alt: e.altKey, moved: false, orig: { length: props.length, manual: stillState.manual.value } }
  window.addEventListener('keydown', onEsc, true)
  e.preventDefault()
}
function move(e: PointerEvent) {
  const d = drag
  if (!d || e.pointerId !== d.pid) return
  d.lastX = e.clientX
  d.alt = e.altKey
  if (!raf) {
    raf = requestAnimationFrame(() => {
      raf = 0
      if (drag) apply(drag)
    })
  }
}
function up(e: PointerEvent) {
  const d = drag
  if (!d || e.pointerId !== d.pid) return
  d.lastX = e.clientX
  d.alt = e.altKey
  if (raf) cancelAnimationFrame(raf)
  raf = 0
  apply(d)
  release(d, e.pointerId)
  finish(false)
}
function cancel(e: PointerEvent) {
  const d = drag
  if (!d || e.pointerId !== d.pid) return
  release(d, e.pointerId)
  finish(true)
}
// Capture lost without up / cancel (the element went away, the browser took the pointer): keep what was done.
function lost(e: PointerEvent) {
  if (drag && e.pointerId === drag.pid) finish(false)
}
onBeforeUnmount(() => finish(false))

// Escape during a drag puts the length from its start back; the capture phase and stopPropagation keep the timeline's own Escape (deselect) out of it.
function onEsc(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !drag) return
  e.preventDefault()
  e.stopPropagation()
  const d = drag
  finish(true)
  release(d, d.pid)
}

function key(e: KeyboardEvent) {
  if (props.locked || e.ctrlKey || e.metaKey || e.altKey) return
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
  e.preventDefault()
  e.stopPropagation()
  emit('select')
  const step = (e.shiftKey ? 1 : 1 / 30) * (e.key === 'ArrowLeft' ? -1 : 1)
  transport.setStillLength(clampLen(props.length + step))
}
function fit() {
  if (!props.locked) transport.setStillLength(null)
}
</script>

<template>
  <div
    class="absolute inset-y-1 left-0 rounded-md border bg-primary/25 text-foreground"
    :class="selected ? 'border-primary ring-1 ring-primary' : 'border-primary/60'"
    :style="{ width: `${width}px`, height: `${height - 8}px` }"
    @pointerdown="emit('select')"
  >
    <ThumbStrip :thumbs="thumbs" :width="width" :height="height - 10" :pps="pps" :t0="null" />
    <div class="pointer-events-none absolute inset-y-0 flex items-center overflow-hidden text-[11px] font-medium" :style="{ left: '8px', right: `${grab * 0.6 + 6}px` }">
      <span class="truncate" :title="label">{{ label }}</span>
    </div>
    <span
      v-if="dragging"
      class="pointer-events-none absolute left-1/2 top-1/2 z-[3] -translate-x-1/2 -translate-y-1/2 rounded bg-background/90 px-1.5 py-0.5 text-[10px] tabular-nums shadow-sm"
      aria-hidden="true"
    >
      {{ lengthText }}
    </span>
    <div
      role="slider"
      tabindex="0"
      data-arrows
      class="group/h absolute inset-y-0 right-0 flex touch-none select-none items-stretch justify-end outline-none"
      :class="locked ? 'cursor-not-allowed opacity-60' : 'cursor-ew-resize'"
      :style="{ width: `${grab}px` }"
      aria-label="Picture length"
      :aria-valuemin="MIN_STILL_LENGTH"
      :aria-valuemax="MAX_STILL_LENGTH"
      :aria-valuenow="length.toFixed(2)"
      :aria-valuetext="lengthText"
      :aria-disabled="locked"
      @pointerdown="down"
      @pointermove="move"
      @pointerup="up"
      @pointercancel="cancel"
      @lostpointercapture="lost"
      @keydown="key"
      @dblclick.stop="fit"
    >
      <span class="flex w-2.5 items-center justify-center rounded-r-[5px] bg-primary group-hover/h:brightness-110 group-focus-visible/h:ring-2 group-focus-visible/h:ring-ring group-focus-visible/h:ring-inset">
        <span class="h-3 w-px bg-primary-foreground/80" />
      </span>
    </div>
  </div>
</template>
