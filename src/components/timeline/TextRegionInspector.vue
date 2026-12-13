<script setup lang="ts">
import { computed } from 'vue'
import { ElfTextarea } from '@xouyi/elfui'
import { Copy, Eye, EyeOff, Scissors, Trash2 } from '@lucide/vue'
import { MAX_REGIONS, MAX_TEXT_LENGTH, MIN_REGION_LENGTH, type TextRegion } from '../../ascii/regions'
import { audioSpec, duplicateRegion, effectiveRegionEnd, removeRegion, splitRegion, transport, updateRegion, updateText } from '../../composables/useAudioTimeline'
import ColorField from '../ColorField.vue'
import RegionTiming from '../RegionTiming.vue'
import SliderField from '../SliderField.vue'
import TipButton from './TipButton.vue'

// The row for the selected text region: on/off and the actions, the text, its place and colour, start / end and the typewriter fades.
const props = defineProps<{ region: TextRegion }>()
const emit = defineEmits<{ select: [id: string] }>()

const canSplit = computed(() => {
  const t = transport.time.value
  return t >= props.region.start + MIN_REGION_LENGTH && t <= effectiveRegionEnd(props.region) - MIN_REGION_LENGTH && audioSpec.textRegions.length < MAX_REGIONS
})
const full = computed(() => audioSpec.textRegions.length >= MAX_REGIONS)
const text = computed({ get: () => props.region.text, set: (v: string) => updateText(props.region.id, { text: v }) })
const x = computed({ get: () => props.region.x, set: (v: number) => updateText(props.region.id, { x: v }) })
const y = computed({ get: () => props.region.y, set: (v: number) => updateText(props.region.id, { y: v }) })
const color = computed({ get: () => props.region.color, set: (v: string) => updateText(props.region.id, { color: v }) })
const split = () => void splitRegion('text', props.region.id, transport.time.value)
function dup() {
  const id = duplicateRegion('text', props.region.id)
  if (id) emit('select', id)
}
</script>

<template>
  <div class="grid gap-2 px-2 py-2 text-xs" role="group" aria-label="Text region">
    <div class="flex items-center gap-x-2">
      <span class="size-2.5 shrink-0 rounded-full bg-info" aria-hidden="true" />
      <span class="font-medium">Text</span>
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
    <div class="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      <div class="grid content-start gap-3">
        <ElfTextarea v-model="text" :rows="3" :maxlength="MAX_TEXT_LENGTH" spellcheck="false" aria-label="Text" />
        <ColorField v-model="color" label="Colour" />
        <SliderField v-model="x" label="X" suffix="%" :min="0" :max="100" :step="1" :default-value="50" />
        <SliderField v-model="y" label="Y" suffix="%" :min="0" :max="100" :step="1" :default-value="85" />
      </div>
      <RegionTiming kind="text" :region="region" class="!mb-0 !border-b-0 !pb-0" />
    </div>
  </div>
</template>
