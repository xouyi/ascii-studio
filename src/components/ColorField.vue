<script setup lang="ts">
import { useId } from 'vue'
import { ElfLabel } from '@xouyi/elfui'
import HintButton from './HintButton.vue'

const model = defineModel<string>({ required: true })
defineProps<{ label: string; disabled?: boolean; hint?: string }>()
const id = useId()
</script>

<template>
  <div class="relative flex items-center justify-between gap-3 max-lg:min-h-10">
    <span class="relative z-10 flex min-w-0 items-center gap-1.5">
      <ElfLabel :for="id">{{ label }}</ElfLabel>
      <HintButton v-if="hint" :hint="hint" :label="label" />
    </span>
    <!-- The browser opens its picker at the input's left edge. The real input is invisible and wider than the swatch, so the picker has room and is not cut off by the window's right edge. -->
    <input :id="id" v-model="model" type="color" :disabled="disabled" class="peer absolute inset-y-0 right-0 w-60 max-w-full cursor-pointer opacity-0 disabled:cursor-not-allowed" />
    <span class="pointer-events-none h-9 w-16 shrink-0 rounded-md border border-border p-1 peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-disabled:opacity-50 max-lg:h-10" aria-hidden="true">
      <span class="block size-full rounded-sm" :style="{ background: model }" />
    </span>
  </div>
</template>
