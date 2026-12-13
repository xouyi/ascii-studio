<script setup lang="ts">
import { computed } from 'vue'
import { ElfInput } from '@xouyi/elfui'
import { Copy, Eye, EyeOff, Scissors, Trash2 } from '@lucide/vue'
import { MAX_REGIONS, MIN_REGION_LENGTH, type TextRegion } from '../../ascii/regions'
import { MAX_TEXT_LENGTH } from '../../ascii/textStyle'
import { audioSpec, duplicateRegion, effectiveRegionEnd, removeRegion, setRegionLength, splitRegion, transport, updateRegion, updateText } from '../../composables/useAudioTimeline'
import TipButton from './TipButton.vue'

// The row for the selected text region: on/off and the actions, a quick one-line text and the length. Everything else is in the side panel's Text tab.
const props = defineProps<{ region: TextRegion }>()
const emit = defineEmits<{ select: [id: string] }>()

const canSplit = computed(() => {
  const t = transport.time.value
  return t >= props.region.start + MIN_REGION_LENGTH && t <= effectiveRegionEnd(props.region) - MIN_REGION_LENGTH && audioSpec.textRegions.length < MAX_REGIONS
})
const full = computed(() => audioSpec.textRegions.length >= MAX_REGIONS)
const BREAK = ' \u21b5 ' // a line break, as shown in the one-line field
const text = computed({ get: () => props.region.text.replaceAll('\n', BREAK), set: (v: string) => updateText(props.region.id, { text: v.replaceAll(BREAK, '\n') }) })
const length = computed(() => Math.round((effectiveRegionEnd(props.region) - props.region.start) * 100) / 100)
function onLength(e: Event) {
  const input = e.target as HTMLInputElement
  setRegionLength('text', props.region.id, input.valueAsNumber)
  input.value = String(Math.round((effectiveRegionEnd(props.region) - props.region.start) * 100) / 100)
}
const split = () => void splitRegion('text', props.region.id, transport.time.value)
function dup() {
  const id = duplicateRegion('text', props.region.id)
  if (id) emit('select', id)
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-x-2 gap-y-2 px-2 py-2 text-xs" role="group" aria-label="Text region">
    <span class="size-2.5 shrink-0 rounded-full bg-info" aria-hidden="true" />
    <span class="font-medium">Text</span>
    <ElfInput v-model="text" class="h-8 min-w-32 flex-1 max-lg:h-10" :maxlength="MAX_TEXT_LENGTH" spellcheck="false" aria-label="Text" />
    <label class="flex items-center gap-1.5">
      <span class="text-muted-foreground">Length</span>
      <ElfInput type="number" inputmode="decimal" class="h-8 w-20 tabular-nums max-lg:h-10" :model-value="length" min="0.2" step="0.1" :disabled="region.toEnd" aria-label="Length in seconds" @change="onLength" />
    </label>
    <span class="ml-auto flex shrink-0 items-center gap-0.5">
      <TipButton :label="region.enabled ? 'Turn region off' : 'Turn region on'" :tip="region.enabled ? 'On: click to turn off' : 'Off: click to turn on'" :pressed="region.enabled" @click="updateRegion('text', region.id, { enabled: !region.enabled })">
        <Eye v-if="region.enabled" class="size-4" />
        <EyeOff v-else class="size-4" />
      </TipButton>
      <TipButton label="Split at playhead" :tip="canSplit ? 'Split at playhead (S)' : 'Move the playhead over the region to split'" :disabled="!canSplit" @click="split"><Scissors class="size-4" /></TipButton>
      <TipButton label="Duplicate region" :tip="full ? `Up to ${MAX_REGIONS} texts` : 'Duplicate (Ctrl+D)'" :disabled="full" @click="dup"><Copy class="size-4" /></TipButton>
      <TipButton label="Delete region" tip="Delete (Del)" @click="removeRegion('text', region.id)"><Trash2 class="size-4" /></TipButton>
    </span>
  </div>
</template>
