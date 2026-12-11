<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { transport } from '../../composables/useAudioTimeline'

// One line across ruler and tracks, moved with a transform only; the rest of the panel does not re-render with it.
// `origin` = where the kept range starts on the ruler (the video's trim start); `duration` = the kept length.
// transport.time ticks only ~15x/s while playing, so between ticks the line is extrapolated on animation frames
// (written straight to the element, no re-render). Every instance re-bases on the same tick, so they stay in step.
const props = defineProps<{ pps: number; duration: number; origin: number; knob?: boolean }>()
const el = ref<HTMLElement | null>(null)
/** The longest a stalled source may be extrapolated (s). */
const MAX_AHEAD = 0.1

let baseT = 0
let baseAt = 0
let raf = 0

function place(t: number) {
  if (!el.value) return
  const c = Math.min(Math.max(t, 0), props.duration)
  el.value.style.transform = `translate3d(${((props.origin + c) * props.pps).toFixed(2)}px,0,0)`
}
function frame() {
  raf = 0
  if (!transport.playing.value) return
  place(baseT + Math.min((performance.now() - baseAt) / 1000, MAX_AHEAD))
  raf = requestAnimationFrame(frame)
}
function stop() {
  if (raf) cancelAnimationFrame(raf)
  raf = 0
}
function sync() {
  stop()
  baseT = transport.time.value
  baseAt = performance.now()
  place(baseT)
  if (transport.playing.value) raf = requestAnimationFrame(frame)
}

onMounted(sync)
watch([() => transport.time.value, () => transport.playing.value], sync, { flush: 'post' })
watch(() => [props.pps, props.origin, props.duration], () => place(transport.playing.value ? baseT + Math.min((performance.now() - baseAt) / 1000, MAX_AHEAD) : transport.time.value), { flush: 'post' })
onBeforeUnmount(stop)
</script>

<template>
  <div ref="el" class="pointer-events-none absolute inset-y-0 left-0 z-10 w-0" aria-hidden="true">
    <div class="absolute inset-y-0 -left-px w-0.5 bg-primary" />
    <div v-if="knob !== false" class="absolute -left-[5px] top-0 h-3 w-[11px] rounded-b-[3px] rounded-t-sm bg-primary [clip-path:polygon(0_0,100%_0,100%_60%,50%_100%,0_60%)]" />
  </div>
</template>
