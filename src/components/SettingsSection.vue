<script setup lang="ts">
import { ElfButton, ElfCollapsible, ElfCollapsibleContent, ElfCollapsibleTrigger, ElfTooltip, ElfTooltipContent, ElfTooltipTrigger } from '@xouyi/elfui'
import { ChevronRight, RotateCcw } from '@lucide/vue'

const open = defineModel<boolean>('open', { required: true })
defineProps<{ title: string; dirty: boolean }>()
const emit = defineEmits<{ reset: [] }>()
</script>

<template>
  <ElfCollapsible v-model:open="open" class="border-b border-border last:border-b-0">
    <div class="flex items-center gap-1">
      <ElfCollapsibleTrigger
        class="flex min-h-9 max-lg:min-h-10 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronRight class="size-4 shrink-0 text-muted-foreground transition-transform" :class="open ? 'rotate-90' : ''" aria-hidden="true" />
        <span class="truncate">{{ title }}</span>
      </ElfCollapsibleTrigger>
      <ElfTooltip v-if="dirty">
        <ElfTooltipTrigger as-child>
          <ElfButton variant="ghost" size="icon" class="size-7 max-lg:size-10" :aria-label="`Reset ${title.toLowerCase()}`" @click="emit('reset')">
            <RotateCcw class="size-3.5" aria-hidden="true" />
          </ElfButton>
        </ElfTooltipTrigger>
        <ElfTooltipContent>Reset {{ title.toLowerCase() }}</ElfTooltipContent>
      </ElfTooltip>
    </div>
    <ElfCollapsibleContent>
      <div class="grid gap-4 pt-1 pb-4"><slot /></div>
    </ElfCollapsibleContent>
  </ElfCollapsible>
</template>
