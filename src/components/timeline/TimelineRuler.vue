<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { transport } from '../../composables/useAudioTimeline'
import { formatTime, fromRuler, tickDecimals, tickSpacing, ticksInRange } from './timelineMath'

// Time ticks for the visible part of the timeline, plus scrubbing: pointer down / drag seeks (once per frame),
// arrow keys step (1/30 s, Shift 1 s). Emits nothing; it talks to the transport directly.
// `duration` is the length of the whole source (the ruler shows all of it); `origin` / `kept` the trimmed part in it.
const props = defineProps<{ pps: number; duration: number; width: number; visFrom: number; visTo: number; origin: number; kept: number; beats: number[] }>()

const lane = ref<HTMLElement | null>(null)
const spacing = computed(() => tickSpacing(props.pps))
const decimals = computed(() => tickDecimals(spacing.value.major))
const ticks = computed(() => {
  const { major, minor } = spacing.value
  return ticksInRange(props.visFrom / props.pps, Math.min(props.visTo / props.pps, props.duration), major, minor).map((t) => ({
    x: t.t * props.pps,
    major: t.major,
    label: t.major ? formatTime(t.t, decimals.value) : '',
  }))
})

// Beat ticks (engine seconds in `beats`, already limited to the visible kept range); none when too dense to read.
const beatXs = computed(() => {
  const b = props.beats
  if (b.length === 0) return []
  if (b.length > 1 && ((b[b.length - 1]! - b[0]!) / (b.length - 1)) * props.pps < 4) return []
  return b.map((t) => (props.origin + t) * props.pps)
})

// aria-valuenow follows the playhead by writing the attribute directly (no re-render of the ticks).
watch(
  () => transport.time.value,
  (t) => lane.value?.setAttribute('aria-valuenow', t.toFixed(2)),
  { flush: 'post' },
)

let pid = -1
let lastX = 0
let raf = 0
const seekAt = (clientX: number) => {
  const el = lane.value
  if (!el || props.pps <= 0) return
  const r = (clientX - el.getBoundingClientRect().left) / props.pps
  transport.seek(fromRuler(r, props.origin, props.kept))
}
function flush() {
  raf = 0
  seekAt(lastX)
}
function down(e: PointerEvent) {
  if (e.pointerType === 'mouse' && e.button !== 0) return
  const el = e.currentTarget as HTMLElement
  pid = e.pointerId
  lastX = e.clientX
  try {
    el.setPointerCapture(pid)
  } catch {
    /* already gone */
  }
  el.focus({ preventScroll: true })
  seekAt(e.clientX)
}
function move(e: PointerEvent) {
  if (e.pointerId !== pid) return
  lastX = e.clientX
  if (!raf) raf = requestAnimationFrame(flush)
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
  else if (e.key === 'End') t = props.kept
  if (t === null) return
  e.preventDefault()
  e.stopPropagation()
  transport.seek(Math.min(props.kept, Math.max(0, t)))
}
onBeforeUnmount(() => {
  if (raf) cancelAnimationFrame(raf)
  raf = 0
  pid = -1
})
</script>

<template>
  <div
    ref="lane"
    class="relative h-full cursor-pointer touch-none select-none overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset"
    :style="{ width: `${width}px` }"
    role="slider"
    aria-label="Playhead"
    aria-valuemin="0"
    :aria-valuemax="kept.toFixed(2)"
    aria-valuenow="0"
    tabindex="0"
    @pointerdown="down"
    @pointermove="move"
    @pointerup="end"
    @pointercancel="end"
    @lostpointercapture="end"
    @keydown="key"
  >
    <div v-for="x in beatXs" :key="`b${x}`" class="pointer-events-none absolute bottom-0 h-[5px] w-px bg-track-fx" :style="{ left: `${x}px` }" aria-hidden="true" />
    <template v-for="t in ticks" :key="t.x">
      <div class="absolute bottom-0 w-px" :class="t.major ? 'h-2.5 bg-muted-foreground/60' : 'h-1.5 bg-border'" :style="{ left: `${t.x}px` }" />
      <span v-if="t.major" class="absolute top-1 translate-x-1 text-[10px] leading-3 tabular-nums text-muted-foreground" :style="{ left: `${t.x}px` }">{{ t.label }}</span>
    </template>
  </div>
</template>
