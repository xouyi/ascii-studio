<script setup lang="ts">
// The output size: Original, Free, then the ready-made sizes grouped by platform. The value is the crop's ratio id.
import { useId } from 'vue'
import {
  ElfSelect, ElfSelectContent, ElfSelectGroup, ElfSelectItem, ElfSelectLabel, ElfSelectSeparator, ElfSelectTrigger, ElfSelectValue,
} from '@xouyi/elfui'
import { presetGroups, presetName, presetOf, presetText } from '../ascii/frames'

const props = defineProps<{ value: string; disabled?: boolean; label: string }>()
/** The closed select names the platform too ("Spotify Album cover"), since two platforms share labels like "Post". */
function shown(): string {
  const p = presetOf(props.value)
  return p ? presetName(p) : props.value === 'free' ? 'Free' : 'Original'
}
const emit = defineEmits<{ change: [id: string] }>()
const id = useId()
const groups = presetGroups()
</script>

<template>
  <ElfSelect :model-value="value" :disabled="disabled" @update:model-value="(v) => typeof v === 'string' && v !== value && emit('change', v)">
    <ElfSelectTrigger :id="id" :aria-label="label" class="w-full min-w-0 max-lg:h-10">
      <ElfSelectValue class="truncate">{{ shown() }}</ElfSelectValue>
    </ElfSelectTrigger>
    <ElfSelectContent class="max-h-80">
      <ElfSelectItem value="original">Original</ElfSelectItem>
      <ElfSelectItem value="free">Free</ElfSelectItem>
      <template v-for="g in groups" :key="g.group">
        <ElfSelectSeparator />
        <ElfSelectGroup>
          <ElfSelectLabel>{{ g.group }}</ElfSelectLabel>
          <ElfSelectItem v-for="p in g.presets" :key="p.id" :value="p.id">{{ presetText(p) }}</ElfSelectItem>
        </ElfSelectGroup>
      </template>
    </ElfSelectContent>
  </ElfSelect>
</template>
