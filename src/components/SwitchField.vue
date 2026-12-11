<script setup lang="ts">
import { useId } from 'vue'
import { ElfLabel, ElfSwitch } from '@xouyi/elfui'

const model = defineModel<boolean>({ required: true })
defineProps<{ label: string }>()
const id = useId()
</script>

<template>
  <div class="flex items-center justify-between gap-3 max-lg:min-h-10">
    <ElfLabel :for="id">{{ label }}</ElfLabel>
    <ElfSwitch :id="id" v-model="model" />
  </div>
</template>
