<script setup lang="ts">
import { useId } from 'vue'
import { ElfInput, ElfLabel } from '@xouyi/elfui'
import HintButton from './HintButton.vue'

const model = defineModel<string>({ required: true })
defineProps<{ label: string; disabled?: boolean; hint?: string }>()
const id = useId()
</script>

<template>
  <div class="flex items-center justify-between gap-3 max-lg:min-h-10">
    <span class="flex min-w-0 items-center gap-1.5">
      <ElfLabel :for="id">{{ label }}</ElfLabel>
      <HintButton v-if="hint" :hint="hint" :label="label" />
    </span>
    <ElfInput :id="id" v-model="model" type="color" :disabled="disabled" class="h-9 w-16 max-lg:h-10 cursor-pointer p-1" />
  </div>
</template>
