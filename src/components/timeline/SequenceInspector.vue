<script setup lang="ts">
import { computed, ref } from 'vue'
import { ElfButton, ElfInput, ElfPopover, ElfPopoverContent, ElfPopoverTrigger, ElfTooltip, ElfTooltipContent, ElfTooltipTrigger } from '@xouyi/elfui'
import { ChevronLeft, ChevronRight, Copy, RotateCcw, Scissors, Trash2 } from '@lucide/vue'
import { MAX_IMAGE_LENGTH, MIN_IMAGE_LENGTH } from '../../ascii/sequenceTimeline'
import { sequenceActions, sequenceState, type SeqClipView } from '../../composables/useSequence'
import { beats } from '../../composables/useBeats'
import { audioEndTime, transport } from '../../composables/useAudioTimeline'
import TipButton from './TipButton.vue'
import { formatTime } from './timelineMath'

// The row for the selected clip of a sequence: a picture's length, or a GIF's / video's In and Out (typed here, or drag the
// block's right edge), and moving or deleting the clip.
const props = defineProps<{ clip: SeqClipView }>()
const emit = defineEmits<{ select: [id: string | null] }>()

const index = computed(() => sequenceState.clips.value.findIndex((c) => c.id === props.clip.id))
const count = computed(() => sequenceState.clips.value.length)
const locked = transport.locked
const round2 = (v: number) => Math.round(v * 100) / 100
/** The picture's length that makes the whole sequence end with the last audio clip; null when there is no audio or it cannot. */
const fitLength = computed(() => {
  if (props.clip.kind !== 'image' || audioEndTime.value <= 0) return null
  const end = sequenceState.clips.value.reduce((m, c) => Math.max(m, c.start + c.length), 0)
  const len = props.clip.length + (audioEndTime.value - end)
  return Math.abs(len - props.clip.length) < 0.01 || len < MIN_IMAGE_LENGTH || len > MAX_IMAGE_LENGTH ? null : len
})
function fit() {
  if (fitLength.value !== null) sequenceActions.setLength(props.clip.id, fitLength.value)
}
const pictures = computed(() => sequenceState.clips.value.filter((c) => c.kind === 'image'))
const allSame = computed(() => pictures.value.every((c) => Math.abs(c.length - props.clip.length) < 0.0005))
const seqEnd = computed(() => sequenceState.clips.value.reduce((m, c) => Math.max(m, c.start + c.length), 0))
/** Spread has something to do: audio exists and the pictures differ or the end is off. */
const canSpread = computed(() => audioEndTime.value > 0 && pictures.value.length > 0 && (!allSame.value || Math.abs(seqEnd.value - audioEndTime.value) >= 0.002))
const beatsOpen = ref(false)
const canBeat = computed(() => beats.value.length >= 2)
function cut(every: number) {
  beatsOpen.value = false
  sequenceActions.cutOnBeats(every, beats.value)
}
const latest = () => sequenceState.clips.value.find((c) => c.id === props.clip.id) ?? props.clip

/** Applies a typed number; whatever was typed, the field then shows what is really used. */
function onLength(e: Event) {
  const input = e.target as HTMLInputElement
  if (Number.isFinite(input.valueAsNumber)) sequenceActions.setLength(props.clip.id, input.valueAsNumber)
  input.value = String(round2(latest().length))
}
function onIn(e: Event) {
  const input = e.target as HTMLInputElement
  const c = latest()
  if (Number.isFinite(input.valueAsNumber)) sequenceActions.setTrim(c.id, input.valueAsNumber, c.trimEnd)
  input.value = String(round2(latest().trimStart))
}
function onOut(e: Event) {
  const input = e.target as HTMLInputElement
  const c = latest()
  if (Number.isFinite(input.valueAsNumber)) sequenceActions.setTrim(c.id, c.trimStart, input.valueAsNumber)
  input.value = String(round2(latest().trimEnd))
}
/** The copy becomes the selection like the audio clip's Duplicate; the inspector row is replaced by the copy's. */
function dup() {
  void sequenceActions.duplicate(props.clip.id).then((id) => { if (id) emit('select', id) })
}
</script>

<template>
  <div class="flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1.5 px-2 py-2 text-xs tabular-nums" role="group" :aria-label="`Clip ${clip.name}`">
    <span class="max-w-28 shrink-0 truncate font-medium sm:max-w-40" :title="clip.name">{{ clip.name }}</span>
    <template v-if="clip.kind === 'image'">
      <span class="shrink-0 text-muted-foreground">Length</span>
      <ElfInput
        type="number"
        inputmode="decimal"
        class="h-7 w-20 shrink-0 tabular-nums"
        :model-value="round2(clip.length)"
        :min="MIN_IMAGE_LENGTH"
        :max="MAX_IMAGE_LENGTH"
        step="0.1"
        :disabled="locked"
        aria-label="Length in seconds"
        @change="onLength"
      />
      <span class="shrink-0 text-muted-foreground">s</span>
      <ElfTooltip>
        <ElfTooltipTrigger as-child>
          <span class="inline-flex">
            <ElfButton variant="ghost" size="sm" class="h-7 shrink-0 px-2 text-xs" :disabled="allSame || locked" @click="sequenceActions.setAllLengths(clip.length)">All</ElfButton>
          </span>
        </ElfTooltipTrigger>
        <ElfTooltipContent>Give every picture this length</ElfTooltipContent>
      </ElfTooltip>
      <ElfButton variant="ghost" size="sm" class="h-7 shrink-0 px-2 text-xs" :disabled="fitLength === null || locked" @click="fit">Fit to audio</ElfButton>
      <ElfTooltip>
        <ElfTooltipTrigger as-child>
          <span class="inline-flex">
            <ElfButton variant="ghost" size="sm" class="h-7 shrink-0 px-2 text-xs" :disabled="!canSpread || locked" @click="sequenceActions.spreadToAudio()">Spread all</ElfButton>
          </span>
        </ElfTooltipTrigger>
        <ElfTooltipContent>Same length for every picture, ending with the audio</ElfTooltipContent>
      </ElfTooltip>
      <ElfPopover v-model:open="beatsOpen">
        <ElfTooltip>
          <ElfTooltipTrigger as-child>
            <span class="inline-flex">
              <ElfPopoverTrigger as-child>
                <ElfButton variant="ghost" size="sm" class="h-7 shrink-0 px-2 text-xs" :disabled="!canBeat || locked">On beats</ElfButton>
              </ElfPopoverTrigger>
            </span>
          </ElfTooltipTrigger>
          <ElfTooltipContent>Cut the pictures on the beat</ElfTooltipContent>
        </ElfTooltip>
        <ElfPopoverContent class="w-auto p-2">
          <div class="mb-1.5 text-xs text-muted-foreground">Beats per picture</div>
          <div class="flex gap-1">
            <ElfButton v-for="n in [1, 2, 4, 8]" :key="n" variant="subtle" size="sm" class="h-7 w-8 px-0 text-xs tabular-nums" @click="cut(n)">{{ n }}</ElfButton>
          </div>
        </ElfPopoverContent>
      </ElfPopover>
    </template>
    <template v-else>
      <span class="shrink-0 text-muted-foreground">Trim</span>
      <label class="flex shrink-0 items-center gap-1.5">
        <span class="text-muted-foreground">In</span>
        <ElfInput type="number" inputmode="decimal" class="h-7 w-20 tabular-nums" :model-value="round2(clip.trimStart)" min="0" :max="clip.native" step="0.1" :disabled="locked" aria-label="In point in seconds" @change="onIn" />
      </label>
      <label class="flex shrink-0 items-center gap-1.5">
        <span class="text-muted-foreground">Out</span>
        <ElfInput type="number" inputmode="decimal" class="h-7 w-20 tabular-nums" :model-value="round2(clip.trimEnd)" min="0" :max="clip.native" step="0.1" :disabled="locked" aria-label="Out point in seconds" @change="onOut" />
      </label>
      <span class="flex h-7 shrink-0 items-center gap-2 rounded-md border border-border bg-background px-2"><span class="text-muted-foreground">Kept</span><span class="font-medium">{{ formatTime(clip.length, 2) }}</span></span>
      <TipButton label="Reset trim" tip="Keep the whole clip" :disabled="!clip.trimmed || locked" @click="sequenceActions.setTrim(clip.id, 0, clip.native)"><RotateCcw class="size-4" /></TipButton>
    </template>
    <span class="ml-auto flex shrink-0 items-center gap-0.5">
      <TipButton label="Split at playhead" tip="Split at playhead (S)" :disabled="locked || sequenceState.full.value" @click="sequenceActions.split(clip.id)"><Scissors class="size-4" /></TipButton>
      <TipButton label="Duplicate clip" tip="Duplicate (Ctrl+D)" :disabled="locked || sequenceState.full.value" @click="dup"><Copy class="size-4" /></TipButton>
      <TipButton label="Move left" tip="Move left" :disabled="index <= 0 || locked" @click="sequenceActions.move(clip.id, -1)"><ChevronLeft class="size-4" /></TipButton>
      <TipButton label="Move right" tip="Move right" :disabled="index < 0 || index >= count - 1 || locked" @click="sequenceActions.move(clip.id, 1)"><ChevronRight class="size-4" /></TipButton>
      <TipButton label="Delete clip" tip="Delete clip" :disabled="locked" @click="sequenceActions.remove(clip.id)"><Trash2 class="size-4" /></TipButton>
    </span>
  </div>
</template>
