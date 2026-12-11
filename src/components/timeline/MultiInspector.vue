<script setup lang="ts">
import { computed } from 'vue'
import { ElfInput } from '@xouyi/elfui'
import { Trash2, Volume2, VolumeX } from '@lucide/vue'
import { MAX_IMAGE_LENGTH, MIN_IMAGE_LENGTH } from '../../ascii/sequenceTimeline'
import { audioSpec, removeClip, transport, updateClip } from '../../composables/useAudioTimeline'
import { sequenceActions, sequenceState } from '../../composables/useSequence'
import TipButton from './TipButton.vue'

// The row for several selected clips of one kind: audio clips (mute all, delete) or picture-track clips (one length for the
// pictures among them, delete). Every action is one step for undo.
const props = defineProps<{ kind: 'audio' | 'seq'; ids: string[] }>()

const locked = transport.locked
const round2 = (v: number) => Math.round(v * 100) / 100
const audio = computed(() => audioSpec.clips.filter((c) => props.ids.includes(c.id)))
const allMuted = computed(() => audio.value.length > 0 && audio.value.every((c) => c.muted))
function mute() {
  const m = !allMuted.value
  for (const c of audio.value) updateClip(c.id, { muted: m })
}
const pictures = computed(() => sequenceState.clips.value.filter((c) => props.ids.includes(c.id) && c.kind === 'image'))
const shown = computed(() => (pictures.value[0] ? round2(pictures.value[0].length) : 0))
function onLength(e: Event) {
  const input = e.target as HTMLInputElement
  if (Number.isFinite(input.valueAsNumber)) sequenceActions.setLengths(pictures.value.map((c) => c.id), input.valueAsNumber)
  input.value = String(shown.value)
}
function del() {
  if (props.kind === 'audio') for (const id of props.ids) removeClip(id)
  else sequenceActions.removeMany(props.ids)
}
</script>

<template>
  <div class="flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1.5 px-2 py-2 text-xs tabular-nums" role="group" :aria-label="`${ids.length} clips`">
    <span class="shrink-0 font-medium">{{ ids.length }} clips</span>
    <template v-if="kind === 'audio'">
      <TipButton :label="allMuted ? 'Unmute clips' : 'Mute clips'" :tip="allMuted ? 'Unmute' : 'Mute'" :pressed="allMuted" @click="mute">
        <VolumeX v-if="allMuted" class="size-4" />
        <Volume2 v-else class="size-4" />
      </TipButton>
    </template>
    <template v-else-if="pictures.length > 0">
      <span class="shrink-0 text-muted-foreground">Length</span>
      <ElfInput
        type="number"
        inputmode="decimal"
        class="h-7 w-20 shrink-0 tabular-nums"
        :model-value="shown"
        :min="MIN_IMAGE_LENGTH"
        :max="MAX_IMAGE_LENGTH"
        step="0.1"
        :disabled="locked"
        aria-label="Length in seconds"
        @change="onLength"
      />
      <span class="shrink-0 text-muted-foreground">s</span>
    </template>
    <span class="ml-auto flex shrink-0 items-center gap-0.5">
      <TipButton label="Delete clips" tip="Delete (Del)" :disabled="kind === 'seq' && locked" @click="del"><Trash2 class="size-4" /></TipButton>
    </span>
  </div>
</template>
