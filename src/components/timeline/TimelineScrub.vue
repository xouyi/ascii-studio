<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { transport } from '../../composables/useAudioTimeline'
import { formatTime } from './timelineMath'

// The thin scrub bar the collapsed panel keeps: the kept range from end to end. Nothing runs unless it is being dragged.
const props = defineProps<{ duration: number }>()
const bar = ref<HTMLElement | null>(null)
const fill = computed(() => (props.duration > 0 ? Math.min(1, Math.max(0, transport.time.value / props.duration)) : 0))

let pid = -1
let lastX = 0
let raf = 0
function seekAt(clientX: number) {
  const el = bar.value
  if (!el || props.duration <= 0) return
  const r = el.getBoundingClientRect()
  transport.seek(Math.min(1, Math.max(0, (clientX - r.left) / Math.max(1, r.width))) * props.duration)
}
function down(e: PointerEvent) {
  if (e.pointerType === 'mouse' && e.button !== 0) return
  const el = e.currentTarget as HTMLElement
  pid = e.pointerId
  lastX = e.clientX
  try {
    el.setPointerCapture(pid)
  } catch {
    /* pointer already gone */
  }
  el.focus({ preventScroll: true })
  seekAt(e.clientX)
}
function move(e: PointerEvent) {
  if (e.pointerId !== pid) return
  lastX = e.clientX
  if (!raf) {
    raf = requestAnimationFrame(() => {
      raf = 0
      seekAt(lastX)
    })
  }
}
function end(e: PointerEvent) {
  if (e.pointerId !== pid) return
  if (raf) {
    cancelAnimationFrame(raf)
    raf = 0
    if (e.type === 'pointerup') seekAt(e.clientX)
  }
  const el = e.currentTarget as HTMLElement
  if (el.hasPointerCapture?.(pid)) el.releasePointerCapture(pid)
  pid = -1
}
function key(e: KeyboardEvent) {
  const step = e.shiftKey ? 1 : 1 / 30
  let t: number | null = null
  if (e.key === 'ArrowLeft') t = transport.time.value - step
  else if (e.key === 'ArrowRight') t = transport.time.value + step
  else if (e.key === 'Home') t = 0
  else if (e.key === 'End') t = props.duration
  if (t === null) return
  e.preventDefault()
  e.stopPropagation()
  transport.seek(Math.min(props.duration, Math.max(0, t)))
}
onBeforeUnmount(() => {
  if (raf) cancelAnimationFrame(raf)
  raf = 0
  pid = -1
})
</script>

<template>
  <div
    ref="bar"
    class="group/scrub relative mx-2 mb-1 flex h-4 cursor-pointer touch-none select-none items-center outline-none"
    role="slider"
    aria-label="Playhead"
    aria-valuemin="0"
    :aria-valuemax="duration.toFixed(2)"
    :aria-valuenow="transport.time.value.toFixed(2)"
    :aria-valuetext="formatTime(transport.time.value, 1)"
    tabindex="0"
    data-arrows
    @pointerdown="down"
    @pointermove="move"
    @pointerup="end"
    @pointercancel="end"
    @lostpointercapture="end"
    @keydown="key"
  >
    <div class="relative h-1.5 w-full rounded-full bg-muted group-focus-visible/scrub:ring-2 group-focus-visible/scrub:ring-ring">
      <div class="absolute inset-y-0 left-0 rounded-full bg-primary" :style="{ width: `${fill * 100}%` }" />
      <div class="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary shadow-sm" :style="{ left: `${fill * 100}%` }" />
    </div>
  </div>
</template>
