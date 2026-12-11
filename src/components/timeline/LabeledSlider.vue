<script setup lang="ts">
import { ElfSlider } from '@xouyi/elfui'

// A short label, a small slider and its value, on one line that never wraps (the inspector row scrolls instead).
defineProps<{ label: string; aria: string; value: number; min: number; max: number; step: number; text: string; wide?: boolean }>()
const emit = defineEmits<{ change: [value: number] }>()
const onChange = (v?: number[]) => {
  if (v?.[0] !== undefined) emit('change', v[0])
}
</script>

<template>
  <label class="flex h-7 shrink-0 items-center gap-2 rounded-md border border-border bg-background px-2 whitespace-nowrap">
    <span class="text-muted-foreground">{{ label }}</span>
    <!-- The slider is always as wide as its parent, so the width lives on this wrapper. -->
    <span class="block shrink-0" :class="wide ? 'w-28' : 'w-20'">
      <ElfSlider size="sm" :model-value="[value]" :min="min" :max="max" :step="step" :aria-label="aria" @update:model-value="onChange" />
    </span>
    <output class="w-9 shrink-0 text-right font-medium tabular-nums">{{ text }}</output>
  </label>
</template>
