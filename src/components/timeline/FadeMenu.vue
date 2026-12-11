<script setup lang="ts">
import { ElfButton, ElfPopover, ElfPopoverContent, ElfPopoverTrigger, ElfTooltip, ElfTooltipContent, ElfTooltipTrigger } from '@xouyi/elfui'
import LabeledSlider from './LabeledSlider.vue'

// Both fades of a clip in one compact button (so the inspector row stays on one line); the popover holds the two sliders.
defineProps<{ fadeIn: number; fadeOut: number; max: number; aria: string }>()
const emit = defineEmits<{ 'update:fadeIn': [value: number]; 'update:fadeOut': [value: number] }>()
</script>

<template>
  <ElfPopover>
    <ElfTooltip>
      <ElfTooltipTrigger as-child>
        <ElfPopoverTrigger as-child>
          <ElfButton variant="outline" size="sm" class="h-7 shrink-0 gap-1.5 px-2 text-xs font-normal whitespace-nowrap" :aria-label="`${aria} fades`">
            <span class="text-muted-foreground">Fade</span>
            <span class="font-medium tabular-nums">{{ fadeIn.toFixed(1) }} / {{ fadeOut.toFixed(1) }}s</span>
          </ElfButton>
        </ElfPopoverTrigger>
      </ElfTooltipTrigger>
      <ElfTooltipContent>Fades</ElfTooltipContent>
    </ElfTooltip>
    <ElfPopoverContent class="grid w-auto gap-2 p-3 text-xs">
      <LabeledSlider label="Fade in" :aria="`${aria} fade in`" :value="fadeIn" :min="0" :max="max" :step="0.01" :text="`${fadeIn.toFixed(1)}s`" @change="emit('update:fadeIn', $event)" />
      <LabeledSlider label="Fade out" :aria="`${aria} fade out`" :value="fadeOut" :min="0" :max="max" :step="0.01" :text="`${fadeOut.toFixed(1)}s`" @change="emit('update:fadeOut', $event)" />
    </ElfPopoverContent>
  </ElfPopover>
</template>
