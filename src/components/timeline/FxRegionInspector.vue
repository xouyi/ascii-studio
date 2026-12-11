<script setup lang="ts">
import { computed } from 'vue'
import { ElfInput, ElfSelect, ElfSelectContent, ElfSelectGroup, ElfSelectItem, ElfSelectLabel, ElfSelectTrigger, ElfSelectValue } from '@xouyi/elfui'
import { Copy, Eye, EyeOff, Scissors, Trash2 } from '@lucide/vue'
import { MAX_REGIONS, MAX_REGION_NAME, MIN_REGION_LENGTH, type FxRegion } from '../../ascii/regions'
import { presetGroups } from '../../ascii/audio/reactive'
import { applyFxTo, audioSpec, duplicateRegion, effectiveRegionEnd, removeRegion, splitRegion, transport, updateRegion } from '../../composables/useAudioTimeline'
import { useFxPresets } from '../../composables/useFxPresets'
import TipButton from './TipButton.vue'

// The row for the selected Audio FX region: name, on/off, a preset, intensity, sensitivity, smoothing, start / end, fades and the actions.
const props = defineProps<{ region: FxRegion }>()
const emit = defineEmits<{ select: [id: string] }>()

const saved = useFxPresets().presets
const groups = presetGroups()
const canSplit = computed(() => {
  const t = transport.time.value
  return t >= props.region.start + MIN_REGION_LENGTH && t <= effectiveRegionEnd(props.region) - MIN_REGION_LENGTH && audioSpec.fxRegions.length < MAX_REGIONS
})
const full = computed(() => audioSpec.fxRegions.length >= MAX_REGIONS)
const latest = () => audioSpec.fxRegions.find((r) => r.id === props.region.id) ?? props.region

function pick(v: unknown) {
  if (typeof v !== 'string') return
  const id = v.slice(2)
  const p = v.startsWith('b:') ? groups.flatMap((g) => g.presets).find((x) => x.id === id) : saved.value.find((x) => x.id === id)
  if (p) applyFxTo(props.region.id, p, p.label)
}
function onName(e: Event) {
  const input = e.target as HTMLInputElement
  updateRegion('fx', props.region.id, { name: input.value.trim() })
  input.value = latest().name
}
const split = () => void splitRegion('fx', props.region.id, transport.time.value)
function dup() {
  const id = duplicateRegion('fx', props.region.id)
  if (id) emit('select', id)
}
</script>

<template>
  <div class="flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1.5 px-2 py-2 text-xs tabular-nums" role="group" aria-label="Audio FX region">
    <span class="size-2.5 shrink-0 rounded-full bg-track-fx" aria-hidden="true" />
    <ElfInput class="h-7 w-28 shrink-0 text-xs" :model-value="region.name" :maxlength="MAX_REGION_NAME" placeholder="Audio FX" aria-label="Region name" @change="onName" />
    <TipButton :label="region.enabled ? 'Turn region off' : 'Turn region on'" :tip="region.enabled ? 'On: click to turn off' : 'Off: click to turn on'" :pressed="region.enabled" @click="updateRegion('fx', region.id, { enabled: !region.enabled })">
      <Eye v-if="region.enabled" class="size-4" />
      <EyeOff v-else class="size-4" />
    </TipButton>
    <ElfSelect model-value="" @update:model-value="pick">
      <ElfSelectTrigger size="sm" class="h-7 w-36 shrink-0 text-xs" aria-label="Preset">
        <ElfSelectValue placeholder="Preset" />
      </ElfSelectTrigger>
      <ElfSelectContent>
        <ElfSelectGroup v-for="g in groups" :key="g.group">
          <ElfSelectLabel>{{ g.group }}</ElfSelectLabel>
          <ElfSelectItem v-for="p in g.presets" :key="p.id" :value="`b:${p.id}`">{{ p.label }}</ElfSelectItem>
        </ElfSelectGroup>
        <ElfSelectGroup v-if="saved.length > 0">
          <ElfSelectLabel>Saved</ElfSelectLabel>
          <ElfSelectItem v-for="p in saved" :key="p.id" :value="`u:${p.id}`">{{ p.label }}</ElfSelectItem>
        </ElfSelectGroup>
      </ElfSelectContent>
    </ElfSelect>
    <span class="ml-auto flex shrink-0 items-center gap-0.5">
      <TipButton label="Split at playhead" :tip="canSplit ? 'Split at playhead (S)' : 'Move the playhead over the region to split'" :disabled="!canSplit" @click="split"><Scissors class="size-4" /></TipButton>
      <TipButton label="Duplicate region" :tip="full ? `Up to ${MAX_REGIONS} effects` : 'Duplicate (Ctrl+D)'" :disabled="full" @click="dup"><Copy class="size-4" /></TipButton>
      <TipButton label="Delete region" tip="Delete (Del)" @click="removeRegion('fx', region.id)"><Trash2 class="size-4" /></TipButton>
    </span>
  </div>
</template>
