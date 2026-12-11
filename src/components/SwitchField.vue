<script setup lang="ts">
import { useId } from 'vue'
import { ElfLabel, ElfSwitch } from '@xouyi/elfui'
import HintButton from './HintButton.vue'

const model = defineModel<boolean>({ required: true })
defineProps<{ label: string; hint?: string }>()
const id = useId()
</script>

<template>
  <div class="flex items-center justify-between gap-3 max-lg:min-h-10">
    <span class="flex min-w-0 items-center gap-1.5">
      <ElfLabel :for="id">{{ label }}</ElfLabel>
      <HintButton v-if="hint" :hint="hint" :label="label" />
    </span>
    <ElfSwitch :id="id" v-model="model" />
  </div>
</template>
