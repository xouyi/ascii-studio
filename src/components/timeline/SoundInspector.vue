<script setup lang="ts">
import { computed } from 'vue'
import { ElfInput } from '@xouyi/elfui'
import { RotateCcw, Volume2, VolumeX } from '@lucide/vue'
import { originalWindow } from '../../ascii/audio/types'
import { audioSpec, originalPcm, setOriginal, setOriginalCut } from '../../composables/useAudioTimeline'
import { pcmDuration } from '../../ascii/audio'
import FadeMenu from './FadeMenu.vue'
import LabeledSlider from './LabeledSlider.vue'
import TipButton from './TipButton.vue'

// The row for the video's own sound: mute, volume, fades and putting the cuts back.
const o = computed(() => audioSpec.original)
const len = computed(() => {
  const w = originalWindow(o.value, originalPcm.value ? pcmDuration(originalPcm.value) : 0)
  return Math.max(0, w.to - w.from)
})
const win = computed(() => originalWindow(o.value, originalPcm.value ? pcmDuration(originalPcm.value) : 0))
const round2 = (v: number) => Math.round(v * 100) / 100
/** Applies a typed cut edge; the field then shows what is really used. */
function onFrom(e: Event) {
  const input = e.target as HTMLInputElement
  if (Number.isFinite(input.valueAsNumber)) setOriginalCut(input.valueAsNumber, o.value.to)
  input.value = String(round2(win.value.from))
}
function onTo(e: Event) {
  const input = e.target as HTMLInputElement
  if (Number.isFinite(input.valueAsNumber)) setOriginalCut(o.value.from, input.valueAsNumber)
  input.value = String(round2(win.value.to))
}
const cut = computed(() => o.value.from !== null || o.value.to !== null)
</script>

<template>
  <div class="flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1.5 px-2 py-2 text-xs" role="group" aria-label="Video sound">
    <span class="shrink-0 font-medium">Video sound</span>
    <TipButton :label="o.muted ? 'Unmute video sound' : 'Mute video sound'" :tip="o.muted ? 'Unmute' : 'Mute'" :pressed="o.muted" @click="setOriginal({ muted: !o.muted })">
      <VolumeX v-if="o.muted" class="size-4" />
      <Volume2 v-else class="size-4" />
    </TipButton>
    <label class="flex shrink-0 items-center gap-1.5">
      <span class="text-muted-foreground">From</span>
      <ElfInput type="number" inputmode="decimal" class="h-7 w-20 tabular-nums" :model-value="round2(win.from)" min="0" step="0.1" aria-label="Sound starts at, in seconds" @change="onFrom" />
    </label>
    <label class="flex shrink-0 items-center gap-1.5">
      <span class="text-muted-foreground">To</span>
      <ElfInput type="number" inputmode="decimal" class="h-7 w-20 tabular-nums" :model-value="round2(win.to)" min="0" step="0.1" aria-label="Sound ends at, in seconds" @change="onTo" />
    </label>
    <LabeledSlider label="Volume" aria="Video sound volume" wide :value="Math.round(o.gain * 100)" :min="0" :max="200" :step="1" :text="`${Math.round(o.gain * 100)}%`" @change="setOriginal({ gain: $event / 100 })" />
    <FadeMenu aria="Video sound" :fade-in="o.fadeIn" :fade-out="o.fadeOut" :max="len" @update:fade-in="setOriginal({ fadeIn: $event })" @update:fade-out="setOriginal({ fadeOut: $event })" />
    <span class="ml-auto flex shrink-0 items-center gap-0.5">
      <TipButton label="Reset sound cuts" tip="Reset cuts" :disabled="!cut" @click="setOriginalCut(null, null)"><RotateCcw class="size-4" /></TipButton>
    </span>
  </div>
</template>
