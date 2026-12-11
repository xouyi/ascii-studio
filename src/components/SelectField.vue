<script setup lang="ts">
import { useId } from 'vue'
import { ElfLabel, ElfSelect, ElfSelectContent, ElfSelectItem, ElfSelectTrigger, ElfSelectValue } from '@xouyi/elfui'

const model = defineModel<string>({ required: true })
defineProps<{ label: string; options: { value: string; label: string }[] }>()
const id = useId()
</script>

<template>
  <div class="grid gap-2">
    <ElfLabel :for="id">{{ label }}</ElfLabel>
    <ElfSelect v-model="model">
      <ElfSelectTrigger :id="id" class="w-full max-lg:h-10">
        <ElfSelectValue />
      </ElfSelectTrigger>
      <ElfSelectContent>
        <ElfSelectItem v-for="o in options" :key="o.value" :value="o.value">{{ o.label }}</ElfSelectItem>
      </ElfSelectContent>
    </ElfSelect>
  </div>
</template>
