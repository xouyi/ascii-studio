<script setup lang="ts">
import { useId } from 'vue'
import { ElfLabel, ElfSelect, ElfSelectContent, ElfSelectItem, ElfSelectTrigger, ElfSelectValue } from '@xouyi/elfui'
import HintButton from './HintButton.vue'

const model = defineModel<string>({ required: true })
defineProps<{ label: string; options: { value: string; label: string; disabled?: boolean }[]; hint?: string }>()
const id = useId()
</script>

<template>
  <div class="grid gap-2">
    <span class="flex min-w-0 items-center gap-1.5">
      <ElfLabel :for="id">{{ label }}</ElfLabel>
      <HintButton v-if="hint" :hint="hint" :label="label" />
    </span>
    <ElfSelect v-model="model">
      <ElfSelectTrigger :id="id" class="w-full max-lg:h-10">
        <ElfSelectValue />
      </ElfSelectTrigger>
      <ElfSelectContent>
        <ElfSelectItem v-for="o in options" :key="o.value" :value="o.value" :disabled="o.disabled">{{ o.label }}</ElfSelectItem>
      </ElfSelectContent>
    </ElfSelect>
  </div>
</template>
