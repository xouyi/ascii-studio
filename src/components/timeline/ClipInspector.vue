<script setup lang="ts">
import { computed } from 'vue'
import { ElfInput } from '@xouyi/elfui'
import { Copy, Scissors, Trash2, Volume2, VolumeX } from '@lucide/vue'
import { MAX_CLIPS, MIN_CLIP_DURATION, type AudioClipSpec } from '../../ascii/audio/types'
import { audioSpec, duplicateClip, removeClip, splitClip, transport, updateClip } from '../../composables/useAudioTimeline'
import FadeMenu from './FadeMenu.vue'
import LabeledSlider from './LabeledSlider.vue'
import TipButton from './TipButton.vue'

// The row for the selected audio clip: mute, volume, fades and the clip actions.
const props = defineProps<{ clip: AudioClipSpec }>()
const emit = defineEmits<{ select: [id: string | null] }>()

/** The playhead is inside one of the clip's fades: a split there would change the loudness, so it is refused. */
const inFade = computed(() => {
  const cut = transport.time.value - props.clip.start
  return cut > 0 && cut < props.clip.duration && (cut < props.clip.fadeIn || cut > props.clip.duration - props.clip.fadeOut)
})
const canSplit = computed(() => {
  const t = transport.time.value
  return !inFade.value && t >= props.clip.start + MIN_CLIP_DURATION && t <= props.clip.start + props.clip.duration - MIN_CLIP_DURATION && audioSpec.clips.length < MAX_CLIPS
})
const full = computed(() => audioSpec.clips.length >= MAX_CLIPS)
const round2 = (v: number) => Math.round(v * 100) / 100
const latest = () => audioSpec.clips.find((c) => c.id === props.clip.id) ?? props.clip
/** Applies a typed number (updateClip clamps it); the field then shows what is really used. */
function onStart(e: Event) {
  const input = e.target as HTMLInputElement
  if (Number.isFinite(input.valueAsNumber)) updateClip(props.clip.id, { start: input.valueAsNumber })
  input.value = String(round2(latest().start))
}
function onLength(e: Event) {
  const input = e.target as HTMLInputElement
  if (Number.isFinite(input.valueAsNumber)) updateClip(props.clip.id, { duration: input.valueAsNumber })
  input.value = String(round2(latest().duration))
}
const split = () => void splitClip(props.clip.id, transport.time.value)
function dup() {
  const c = duplicateClip(props.clip.id)
  if (c) emit('select', c.id)
}
</script>

<template>
  <div class="flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1.5 px-2 py-2 text-xs" role="group" :aria-label="`Clip ${clip.name}`">
    <span class="max-w-28 shrink-0 truncate font-medium sm:max-w-40" :title="clip.name">{{ clip.name }}</span>
    <TipButton :label="clip.muted ? 'Unmute clip' : 'Mute clip'" :tip="clip.muted ? 'Unmute' : 'Mute'" :pressed="clip.muted" @click="updateClip(clip.id, { muted: !clip.muted })">
      <VolumeX v-if="clip.muted" class="size-4" />
      <Volume2 v-else class="size-4" />
    </TipButton>
    <label class="flex shrink-0 items-center gap-1.5">
      <span class="text-muted-foreground">Start</span>
      <ElfInput type="number" inputmode="decimal" class="h-7 w-20 tabular-nums" :model-value="round2(clip.start)" step="0.1" aria-label="Start in seconds" @change="onStart" />
    </label>
    <label class="flex shrink-0 items-center gap-1.5">
      <span class="text-muted-foreground">Length</span>
      <ElfInput type="number" inputmode="decimal" class="h-7 w-20 tabular-nums" :model-value="round2(clip.duration)" min="0" step="0.1" aria-label="Length in seconds" @change="onLength" />
    </label>
    <LabeledSlider label="Volume" aria="Clip volume" wide :value="Math.round(clip.gain * 100)" :min="0" :max="200" :step="1" :text="`${Math.round(clip.gain * 100)}%`" @change="updateClip(clip.id, { gain: $event / 100 })" />
    <FadeMenu aria="Clip" :fade-in="clip.fadeIn" :fade-out="clip.fadeOut" :max="clip.duration" @update:fade-in="updateClip(clip.id, { fadeIn: $event })" @update:fade-out="updateClip(clip.id, { fadeOut: $event })" />
    <span class="ml-auto flex shrink-0 items-center gap-0.5">
      <TipButton label="Split at playhead" :tip="canSplit ? 'Split at playhead (S)' : inFade ? 'Cannot split inside a fade' : 'Move the playhead over the clip to split'" :disabled="!canSplit" @click="split"><Scissors class="size-4" /></TipButton>
      <TipButton label="Duplicate clip" :tip="full ? `Up to ${MAX_CLIPS} clips` : 'Duplicate (Ctrl+D)'" :disabled="full" @click="dup"><Copy class="size-4" /></TipButton>
      <TipButton label="Delete clip" tip="Delete (Del)" @click="removeClip(clip.id)"><Trash2 class="size-4" /></TipButton>
    </span>
  </div>
</template>
