<script setup lang="ts">
import { computed } from 'vue'
import { ElfInput, ElfSelect, ElfSelectContent, ElfSelectGroup, ElfSelectItem, ElfSelectLabel, ElfSelectTrigger, ElfSelectValue } from '@xouyi/elfui'
import { Copy, Eye, EyeOff, Scissors, Trash2 } from '@lucide/vue'
import { MAX_REGIONS, MAX_REGION_NAME, MIN_REGION_LENGTH, type LookRegion } from '../../ascii/regions'
import { PRESET_GROUPS, PRESETS, presetSettings } from '../../ascii/settings'
import { toPreset } from '../../ascii/userPresets'
import { audioSpec, duplicateRegion, effectiveRegionEnd, removeRegion, setRegionLook, splitRegion, transport, updateRegion } from '../../composables/useAudioTimeline'
import { useUserPresets } from '../../composables/useUserPresets'
import TipButton from './TipButton.vue'

// The row for the selected look region: name, on/off, a look from the presets, start / end, fades and the actions.
const props = defineProps<{ region: LookRegion }>()
const emit = defineEmits<{ select: [id: string] }>()

const user = useUserPresets().presets
const groups = computed(() => PRESET_GROUPS.map((g) => ({ group: g, presets: PRESETS.filter((p) => p.group === g) })).filter((g) => g.presets.length > 0))
const canSplit = computed(() => {
  const t = transport.time.value
  return t >= props.region.start + MIN_REGION_LENGTH && t <= effectiveRegionEnd(props.region) - MIN_REGION_LENGTH && audioSpec.lookRegions.length < MAX_REGIONS
})
const full = computed(() => audioSpec.lookRegions.length >= MAX_REGIONS)
const latest = () => audioSpec.lookRegions.find((r) => r.id === props.region.id) ?? props.region

function pick(v: unknown) {
  if (typeof v !== 'string') return
  const id = v.slice(2)
  if (v.startsWith('b:')) {
    const p = PRESETS.find((x) => x.id === id)
    if (p) setRegionLook(props.region.id, presetSettings(p, props.region.look), p.label)
  } else {
    const u = user.value.find((x) => x.id === id)
    if (u) setRegionLook(props.region.id, presetSettings(toPreset(u), props.region.look), u.label)
  }
}
function onName(e: Event) {
  const input = e.target as HTMLInputElement
  updateRegion('look', props.region.id, { name: input.value.trim() })
  input.value = latest().name
}
const split = () => void splitRegion('look', props.region.id, transport.time.value)
function dup() {
  const id = duplicateRegion('look', props.region.id)
  if (id) emit('select', id)
}
</script>

<template>
  <div class="flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1.5 px-2 py-2 text-xs tabular-nums" role="group" aria-label="Look region">
    <span class="size-2.5 shrink-0 rounded-full bg-track-look" aria-hidden="true" />
    <ElfInput class="h-7 w-28 shrink-0 text-xs" :model-value="region.name" :maxlength="MAX_REGION_NAME" placeholder="Look" aria-label="Region name" @change="onName" />
    <TipButton :label="region.enabled ? 'Turn region off' : 'Turn region on'" :tip="region.enabled ? 'On: click to turn off' : 'Off: click to turn on'" :pressed="region.enabled" @click="updateRegion('look', region.id, { enabled: !region.enabled })">
      <Eye v-if="region.enabled" class="size-4" />
      <EyeOff v-else class="size-4" />
    </TipButton>
    <ElfSelect model-value="" @update:model-value="pick">
      <ElfSelectTrigger size="sm" class="h-7 w-36 shrink-0 text-xs" aria-label="Look preset">
        <ElfSelectValue placeholder="Look preset" />
      </ElfSelectTrigger>
      <ElfSelectContent>
        <ElfSelectGroup v-for="g in groups" :key="g.group">
          <ElfSelectLabel>{{ g.group }}</ElfSelectLabel>
          <ElfSelectItem v-for="p in g.presets" :key="p.id" :value="`b:${p.id}`">{{ p.label }}</ElfSelectItem>
        </ElfSelectGroup>
        <ElfSelectGroup v-if="user.length > 0">
          <ElfSelectLabel>My presets</ElfSelectLabel>
          <ElfSelectItem v-for="p in user" :key="p.id" :value="`u:${p.id}`">{{ p.label }}</ElfSelectItem>
        </ElfSelectGroup>
      </ElfSelectContent>
    </ElfSelect>
    <span class="ml-auto flex shrink-0 items-center gap-0.5">
      <TipButton label="Split at playhead" :tip="canSplit ? 'Split at playhead (S)' : 'Move the playhead over the region to split'" :disabled="!canSplit" @click="split"><Scissors class="size-4" /></TipButton>
      <TipButton label="Duplicate region" :tip="full ? `Up to ${MAX_REGIONS} looks` : 'Duplicate (Ctrl+D)'" :disabled="full" @click="dup"><Copy class="size-4" /></TipButton>
      <TipButton label="Delete region" tip="Delete (Del)" @click="removeRegion('look', region.id)"><Trash2 class="size-4" /></TipButton>
    </span>
  </div>
</template>
