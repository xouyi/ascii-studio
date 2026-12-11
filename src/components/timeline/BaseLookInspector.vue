<script setup lang="ts">
import { computed } from 'vue'
import { ElfButton, ElfSelect, ElfSelectContent, ElfSelectGroup, ElfSelectItem, ElfSelectLabel, ElfSelectTrigger, ElfSelectValue } from '@xouyi/elfui'
import { Plus } from '@lucide/vue'
import { MAX_REGIONS } from '../../ascii/regions'
import { PRESET_GROUPS, PRESETS, presetSettings } from '../../ascii/settings'
import { toPreset } from '../../ascii/userPresets'
import { audioSpec, baseLook } from '../../composables/useAudioTimeline'
import { useUserPresets } from '../../composables/useUserPresets'

// The row for the base look (the picture's look wherever no look region is): a look preset and "Add region here".
const emit = defineEmits<{ add: [] }>()

const user = useUserPresets().presets
const groups = computed(() => PRESET_GROUPS.map((g) => ({ group: g, presets: PRESETS.filter((p) => p.group === g) })).filter((g) => g.presets.length > 0))
const full = computed(() => audioSpec.lookRegions.length >= MAX_REGIONS)

// Applies in place to the base settings object (the side panel's own object), like the Presets tab does.
function pick(v: unknown) {
  const base = baseLook.value
  if (typeof v !== 'string' || !base) return
  const id = v.slice(2)
  if (v.startsWith('b:')) {
    const p = PRESETS.find((x) => x.id === id)
    if (p) Object.assign(base, presetSettings(p, base))
  } else {
    const u = user.value.find((x) => x.id === id)
    if (u) Object.assign(base, presetSettings(toPreset(u), base))
  }
}
</script>

<template>
  <div class="flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1.5 px-2 py-2 text-xs" role="group" aria-label="Base look">
    <span class="size-2.5 shrink-0 rounded-full bg-track-look" aria-hidden="true" />
    <span class="shrink-0 font-medium">Base look</span>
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
    <ElfButton variant="outline" size="sm" class="h-7 shrink-0 gap-1 px-2 text-xs max-lg:h-9" :disabled="full" @click="emit('add')">
      <Plus class="size-3.5" aria-hidden="true" />
      Add region here
    </ElfButton>
  </div>
</template>
