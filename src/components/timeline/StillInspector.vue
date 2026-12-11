<script setup lang="ts">
import { computed } from 'vue'
import { ElfButton, ElfInput } from '@xouyi/elfui'
import { MAX_STILL_LENGTH, MIN_STILL_LENGTH } from '../../ascii/audio/clips'
import { stillState, timelineDuration, transport } from '../../composables/useAudioTimeline'

// The row for a still picture: how long it lasts. It follows the audio unless a length is typed here or dragged on the track.
const shown = computed(() => Math.round(timelineDuration.value * 100) / 100)
function onLength(e: Event) {
  const input = e.target as HTMLInputElement
  const v = input.valueAsNumber
  if (Number.isFinite(v)) transport.setStillLength(v)
  // Whatever was typed, the field shows the length that is really used (clamped, or unchanged for junk).
  input.value = String(Math.round(timelineDuration.value * 100) / 100)
}
</script>

<template>
  <div class="flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1.5 px-2 py-2 text-xs tabular-nums" role="group" aria-label="Picture length">
    <span class="shrink-0 text-muted-foreground">Length</span>
    <ElfInput
      type="number"
      inputmode="decimal"
      class="h-7 w-20 shrink-0 tabular-nums"
      :model-value="shown"
      :min="MIN_STILL_LENGTH"
      :max="MAX_STILL_LENGTH"
      step="0.1"
      :disabled="transport.locked.value"
      aria-label="Length in seconds"
      @change="onLength"
    />
    <span class="shrink-0 text-muted-foreground">s</span>
    <span class="shrink-0 text-muted-foreground">{{ stillState.manual.value === null ? 'Follows the audio' : 'Set by hand' }}</span>
    <ElfButton variant="ghost" size="sm" class="ml-auto h-7 shrink-0 px-2 text-xs" :disabled="stillState.manual.value === null || transport.locked.value" @click="transport.setStillLength(null)">Fit to audio</ElfButton>
  </div>
</template>
