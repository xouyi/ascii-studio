<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ElfSpinner } from '@xouyi/elfui'
import { envelopeAt } from '../../ascii/audio/analysis'
import { BAND_LABELS } from '../../ascii/audio/reactive'
import { BANDS } from '../../ascii/audio/types'
import { envelopes, hasAudio, liveMic, shapedEnvelopes, timelineDuration, transport } from '../../composables/useAudioTimeline'
import { meterPercent, windowPeak } from './logic'

// transport.time only ticks a few times a second: between ticks the time is extrapolated (at most 0.5 s) by a
// rAF loop that runs only while playing and is cancelled on pause and unmount.
const now = ref(0)
let base = 0
let stamp = 0
let raf = 0

function frame() {
  now.value = base + Math.min(0.5, (performance.now() - stamp) / 1000)
  raf = requestAnimationFrame(frame)
}
function stop() {
  if (raf) cancelAnimationFrame(raf)
  raf = 0
}
watch(
  () => transport.time.value,
  (t) => {
    base = t
    stamp = performance.now()
    if (!transport.playing.value) now.value = t
  },
  { immediate: true },
)
watch(
  () => transport.playing.value,
  (p) => {
    stop()
    if (p) {
      base = transport.time.value
      stamp = performance.now()
      raf = requestAnimationFrame(frame)
    } else now.value = transport.time.value
  },
  { immediate: true },
)
onBeforeUnmount(stop)

const status = computed(() => {
  if (liveMic.value === 'on') return ''
  if (timelineDuration.value <= 0) return 'No timeline for this source'
  if (!hasAudio.value) return 'No sound in this project'
  if (!envelopes.value) return 'Analysing'
  return ''
})
const values = computed(() => {
  const env = shapedEnvelopes.value
  // The tick is the highest value of the last 1.2 s (a pure function of the time, so it needs no state or timer).
  return BANDS.map((b) => ({
    band: b,
    label: BAND_LABELS[b],
    pct: env ? meterPercent(envelopeAt(env, b, now.value)) : 0,
    peak: env ? meterPercent(windowPeak(env[b], env.rate, now.value)) : 0,
  }))
})
</script>

<template>
  <div class="grid gap-1.5 rounded-md border p-2">
    <div v-if="status" class="flex items-center gap-2 text-xs text-muted-foreground" role="status">
      <ElfSpinner v-if="status === 'Analysing'" size="sm" label="Analysing sound" />
      <span>{{ status === 'Analysing' ? 'Analysing…' : status }}</span>
    </div>
    <div v-else class="grid gap-1.5">
      <div v-for="m in values" :key="m.band" class="flex items-center gap-2">
        <span class="w-11 shrink-0 text-xs text-muted-foreground">{{ m.label }}</span>
        <div
          class="relative h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
          role="meter"
          :aria-label="`${m.label} level`"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuenow="m.pct"
        >
          <div class="h-full w-full origin-left rounded-full bg-primary" :style="{ transform: `scaleX(${m.pct / 100})` }" />
          <div v-if="m.peak > m.pct" class="absolute inset-y-0 w-px bg-foreground/40" :style="{ left: `${Math.min(99, m.peak)}%` }" aria-hidden="true" />
        </div>
      </div>
    </div>
  </div>
</template>
