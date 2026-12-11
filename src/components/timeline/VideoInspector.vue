<script setup lang="ts">
import { computed } from 'vue'
import { ElfButton, ElfInput } from '@xouyi/elfui'
import { RotateCcw, Scissors } from '@lucide/vue'
import { MAX_LOOP_SECONDS } from '../../ascii/loopSource'
import { sequenceActions } from '../../composables/useSequence'
import { audioEndTime, transport, videoTrim } from '../../composables/useAudioTimeline'
import TipButton from './TipButton.vue'
import { formatTime } from './timelineMath'

// The row for the video track: where the kept range starts and ends in the source, how long it is, the length of the whole
// project (longer than Kept = the kept range plays again from its start until then), Fit to audio, and Reset.

const locked = transport.locked
const emit = defineEmits<{ select: [id: string | null] }>()
function split() {
  void sequenceActions.split(null).then((id) => { if (id) emit('select', id) })
}
const round2 = (v: number) => Math.round(v * 100) / 100
/** Applies a typed In / Out (the shell clamps it); the field then shows what is really used. */
function onIn(e: Event) {
  const input = e.target as HTMLInputElement
  if (!locked.value && Number.isFinite(input.valueAsNumber)) transport.setTrim(input.valueAsNumber, videoTrim.end.value, 'start')
  input.value = String(round2(videoTrim.start.value))
}
function onOut(e: Event) {
  const input = e.target as HTMLInputElement
  if (!locked.value && Number.isFinite(input.valueAsNumber)) transport.setTrim(videoTrim.start.value, input.valueAsNumber, 'end')
  input.value = String(round2(videoTrim.end.value))
}
const kept = computed(() => videoTrim.end.value - videoTrim.start.value)
/** The project's length: the loop when there is one, else the kept range. */
const shown = computed(() => round2(videoTrim.loop.value ?? kept.value))
/** Where the last audio clip ends (engine seconds). */
const audioEnd = audioEndTime
/** Fit to audio is for a length that does not follow the audio yet, while the audio reaches past the kept range. */
const canFit = computed(() => videoTrim.canLoop.value && !locked.value && audioEnd.value > kept.value + 0.01 && !(videoTrim.loopAuto.value && videoTrim.loop.value !== null))
/** A value above Kept extends the video by looping; at or below it removes the loop. The field then shows what is really used. */
function onLength(e: Event) {
  const input = e.target as HTMLInputElement
  const v = input.valueAsNumber
  if (!locked.value && Number.isFinite(v)) transport.setLoopLength(v > kept.value ? v : null)
  input.value = String(shown.value)
}
function reset() {
  if (videoTrim.active.value) transport.resetTrim()
  transport.setLoopLength(null)
}
</script>

<template>
  <div class="flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1.5 px-2 py-2 text-xs tabular-nums" role="group" aria-label="Video trim">
    <span class="shrink-0 font-medium">Trim</span>
    <label class="flex shrink-0 items-center gap-1.5">
      <span class="text-muted-foreground">In</span>
      <ElfInput type="number" inputmode="decimal" class="h-7 w-20 tabular-nums" :model-value="round2(videoTrim.start.value)" min="0" :max="videoTrim.total.value" step="0.1" :disabled="locked" aria-label="In point in seconds" @change="onIn" />
    </label>
    <label class="flex shrink-0 items-center gap-1.5">
      <span class="text-muted-foreground">Out</span>
      <ElfInput type="number" inputmode="decimal" class="h-7 w-20 tabular-nums" :model-value="round2(videoTrim.end.value)" min="0" :max="videoTrim.total.value" step="0.1" :disabled="locked" aria-label="Out point in seconds" @change="onOut" />
    </label>
    <span class="flex h-7 shrink-0 items-center gap-2 rounded-md border border-border bg-background px-2">
      <span class="text-muted-foreground">Kept</span> <span class="font-medium">{{ formatTime(videoTrim.end.value - videoTrim.start.value, 2) }}</span>
    </span>
    <label v-if="videoTrim.canLoop.value" class="flex shrink-0 items-center gap-1.5">
      <span class="text-muted-foreground">Length</span>
      <ElfInput type="number" inputmode="decimal" class="h-7 w-20 tabular-nums" :model-value="shown" :min="0" :max="MAX_LOOP_SECONDS" step="0.1" :disabled="locked" aria-label="Length in seconds" @change="onLength" />
    </label>
    <ElfButton v-if="videoTrim.canLoop.value" variant="ghost" size="sm" class="h-7 shrink-0 px-2 text-xs" :disabled="!canFit" @click="transport.setLoopAuto(true)">Fit to audio</ElfButton>
    <span v-if="videoTrim.canLoop.value && (videoTrim.loop.value !== null || videoTrim.loopAuto.value)" class="shrink-0 text-muted-foreground">{{ videoTrim.loopAuto.value ? 'Follows the audio' : 'Set by hand' }}</span>
    <span class="ml-auto flex shrink-0 items-center gap-0.5">
      <TipButton label="Split at playhead" tip="Split at playhead (S)" :disabled="transport.locked.value" @click="split"><Scissors class="size-4" /></TipButton>
      <TipButton label="Reset trim and length" tip="Keep the whole video, no loop" :disabled="(!videoTrim.active.value && videoTrim.loop.value === null) || transport.locked.value" @click="reset"><RotateCcw class="size-4" /></TipButton>
    </span>
  </div>
</template>
