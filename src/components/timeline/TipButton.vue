<script setup lang="ts">
import { ElfButton, ElfTooltip, ElfTooltipContent, ElfTooltipTrigger } from '@xouyi/elfui'

// Icon-only button with an accessible name and a tooltip (the span lets disabled buttons still show their tooltip).
defineProps<{ label: string; tip?: string; disabled?: boolean; pressed?: boolean; variant?: 'ghost' | 'subtle' | 'default'; small?: boolean }>()
defineEmits<{ click: [e: MouseEvent] }>()
</script>

<template>
  <ElfTooltip>
    <ElfTooltipTrigger as-child>
      <span class="inline-flex">
        <ElfButton
          size="icon"
          :variant="variant ?? 'ghost'"
          :class="small ? 'size-6 max-lg:size-9' : 'size-7 max-lg:size-9'"
          :aria-label="label"
          :aria-pressed="pressed"
          :disabled="disabled"
          @click="$emit('click', $event)"
        >
          <slot />
        </ElfButton>
      </span>
    </ElfTooltipTrigger>
    <ElfTooltipContent>{{ tip ?? label }}</ElfTooltipContent>
  </ElfTooltip>
</template>
