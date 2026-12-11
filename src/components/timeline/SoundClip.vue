<script setup lang="ts">
import { computed, onBeforeUnmount } from 'vue'
import { audioSpec, setOriginal, setOriginalCut } from '../../composables/useAudioTimeline'
import ClipWaveform from './ClipWaveform.vue'
import { clearSnapGuide, guideFor } from './snapGuide'
import { dragCutEdge, dragFade, fadeHandlePx, formatTime } from './timelineMath'

// The video's own sound on its track: the part that is audible, cut on its own (left / right handles) and faded
// (fade handles). It stays in step with the picture, so it cannot be moved, only cut. Times are engine seconds (0 = the
// first kept frame); the block is drawn at origin + time on the ruler and shows the sound of the WHOLE source there.
const props = defineProps<{
  pps: number
  origin: number
  /** Audible window in engine seconds (from the spec, nulls resolved). */
  from: number
  to: number
  /** Length of the kept range. */
  duration: number
  height: number
  selected: boolean
  visFrom: number
  visTo: number
  /** Snap targets (engine seconds) for a cut edge. */
  targets: () => number[]
}>()
const emit = defineEmits<{ select: []; drag: [active: boolean] }>()

// `audioSpec.original` is replaced as a whole when a project opens: always read it through audioSpec.
const o = {
  get fadeIn() {
    return audioSpec.original.fadeIn
  },
  get fadeOut() {
    return audioSpec.original.fadeOut
  },
  get muted() {
    return audioSpec.original.muted
  },
}
const left = computed(() => (props.origin + props.from) * props.pps)
const width = computed(() => Math.max(2, (props.to - props.from) * props.pps))
const grab = computed(() => Math.max(6, Math.min(14, width.value / 3)))
const fadeInPx = computed(() => fadeHandlePx(o.fadeIn, props.pps, width.value))
const fadeOutPx = computed(() => fadeHandlePx(o.fadeOut, props.pps, width.value))
// Fade handles sit inside the cut handles (never over them) and only show when the block is wide enough for both.
const HANDLE = 14
const inset = computed(() => grab.value + 2)
const showFades = computed(() => width.value >= 2 * (inset.value + HANDLE) + 6)
const maxHandle = computed(() => Math.max(inset.value, width.value - inset.value - HANDLE))
const fadeInX = computed(() => Math.min(maxHandle.value, inset.value + fadeInPx.value))
const fadeOutX = computed(() => Math.min(maxHandle.value, inset.value + fadeOutPx.value))

type Part = 'left' | 'right' | 'fade-in' | 'fade-out'
interface Drag {
  part: Part
  pid: number
  el: HTMLElement
  x0: number
  lastX: number
  alt: boolean
  moved: boolean
  orig: { from: number; to: number; fadeIn: number; fadeOut: number }
}
let drag: Drag | null = null
let raf = 0
const SNAP_PX = 8
const START_PX = 3

function apply(d: Drag) {
  if (!d.moved && Math.abs(d.lastX - d.x0) < START_PX) return
  if (!d.moved) {
    d.moved = true
    emit('drag', true)
  }
  const dt = (d.lastX - d.x0) / props.pps
  const g = d.orig
  if (d.part === 'left' || d.part === 'right') {
    const tg = d.alt ? [] : props.targets()
    const c = dragCutEdge(g, d.part === 'left' ? 'from' : 'to', dt, props.duration, tg, d.alt ? 0 : SNAP_PX / props.pps)
    setOriginalCut(c.from, c.to)
    guideFor([d.part === 'left' ? c.from : c.to], tg, props.origin)
  } else if (d.part === 'fade-in') {
    setOriginal({ fadeIn: dragFade(g.fadeIn, dt, g.to - g.from, 'in') })
  } else {
    setOriginal({ fadeOut: dragFade(g.fadeOut, dt, g.to - g.from, 'out') })
  }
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
    if (revert) {
      setOriginalCut(d.orig.from, d.orig.to)
      setOriginal({ fadeIn: d.orig.fadeIn, fadeOut: d.orig.fadeOut })
    }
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
// Escape during a drag puts the values from its start back; the capture phase and stopPropagation keep the timeline's own Escape (deselect) out of it.
function onEsc(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !drag) return
  e.preventDefault()
  e.stopPropagation()
  const d = drag
  finish(true)
  release(d, d.pid)
}
function down(e: PointerEvent) {
  emit('select')
  if (drag || (e.pointerType === 'mouse' && e.button !== 0)) return
  const el = e.currentTarget as HTMLElement
  const part = el.dataset.part as Part | undefined
  if (!part) return
  el.focus({ preventScroll: true })
  try {
    el.setPointerCapture(e.pointerId)
  } catch {
    /* pointer already gone */
  }
  drag = { part, pid: e.pointerId, el, x0: e.clientX, lastX: e.clientX, alt: e.altKey, moved: false, orig: { from: props.from, to: props.to, fadeIn: o.fadeIn, fadeOut: o.fadeOut } }
  window.addEventListener('keydown', onEsc, true)
  e.preventDefault()
  e.stopPropagation()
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
function lost(e: PointerEvent) {
  if (drag && e.pointerId === drag.pid) finish(false)
}
onBeforeUnmount(() => finish(false))

function key(e: KeyboardEvent, edge: 'left' | 'right') {
  if (e.ctrlKey || e.metaKey || e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
  e.preventDefault()
  e.stopPropagation()
  emit('select')
  const step = (e.shiftKey ? 1 : 1 / 30) * (e.key === 'ArrowLeft' ? -1 : 1)
  const c = dragCutEdge({ from: props.from, to: props.to }, edge === 'left' ? 'from' : 'to', step, props.duration)
  setOriginalCut(c.from, c.to)
}
</script>

<template>
  <div
    class="group/clip absolute inset-y-1 overflow-hidden rounded-md border bg-muted text-foreground"
    :class="[selected ? 'z-[2] border-primary' : 'border-border', o.muted ? 'opacity-50' : '']"
    :style="{ left: `${left}px`, width: `${width}px` }"
    @pointerdown="emit('select')"
  >
    <ClipWaveform class="text-chart-2" source="source" :from="origin + from" :to="origin + to" :width="width" :height="height - 10" :x="left" :vis-from="visFrom" :vis-to="visTo" />
    <svg class="pointer-events-none absolute inset-0 size-full" aria-hidden="true">
      <polygon v-if="fadeInPx > 1" class="fill-background/60" :points="`0,0 ${fadeInPx},0 0,${height - 10}`" />
      <polygon v-if="fadeOutPx > 1" class="fill-background/60" :points="`${width},0 ${width - fadeOutPx},0 ${width},${height - 10}`" />
    </svg>
    <div
      v-for="edge in (['left', 'right'] as const)"
      :key="edge"
      :data-part="edge"
      role="slider"
      tabindex="0"
      data-arrows
      class="absolute inset-y-0 z-[3] cursor-ew-resize touch-none border-primary/0 outline-none hover:border-primary hover:bg-primary/25 focus-visible:bg-primary/25 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      :class="edge === 'left' ? 'left-0 border-l-2' : 'right-0 border-r-2'"
      :style="{ width: `${grab}px` }"
      :aria-label="edge === 'left' ? 'Video sound start' : 'Video sound end'"
      aria-valuemin="0"
      :aria-valuemax="duration.toFixed(2)"
      :aria-valuenow="(edge === 'left' ? from : to).toFixed(2)"
      :aria-valuetext="formatTime(edge === 'left' ? from : to, 1)"
      @pointerdown="down"
      @pointermove="move"
      @pointerup="up"
      @pointercancel="cancel"
      @lostpointercapture="lost"
      @keydown="key($event, edge)"
    />
    <template v-if="showFades">
      <div
        v-for="f in (['fade-in', 'fade-out'] as const)"
        :key="f"
        :data-part="f"
        :title="f === 'fade-in' ? 'Fade in' : 'Fade out'"
        class="absolute bottom-0.5 z-[2] flex size-3.5 cursor-col-resize items-center justify-center rounded-full border-2 border-background bg-primary shadow-sm ring-1 ring-primary touch-none"
        :class="selected ? 'opacity-100' : 'opacity-0 hover:opacity-100 group-hover/clip:opacity-100'"
        :style="f === 'fade-in' ? { left: `${fadeInX}px` } : { right: `${fadeOutX}px` }"
        @pointerdown="down"
        @pointermove="move"
        @pointerup="up"
        @pointercancel="cancel"
        @lostpointercapture="lost"
      />
    </template>
  </div>
</template>
