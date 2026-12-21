<script setup lang="ts">
import { Star } from '@lucide/vue'
import { ElfButton, ElfTooltip, ElfTooltipContent, ElfTooltipTrigger } from '@xouyi/elfui'

// A sibling of the preset card (a button cannot hold a button). Its tabindex follows the card's roving one, so only the card
// that holds the tab stop is followed by a reachable star.
defineProps<{ starred: boolean; tabindex: number }>()
defineEmits<{ toggle: [] }>()
</script>

<template>
  <ElfTooltip>
    <ElfTooltipTrigger as-child>
      <ElfButton
        variant="ghost"
        size="icon"
        class="absolute top-2.5 left-2.5 size-6 rounded-full bg-background/70 backdrop-blur-sm hover:bg-background/90 opacity-0 transition-opacity group-focus-within/c:opacity-100 group-hover/c:opacity-100 aria-pressed:opacity-100 pointer-coarse:opacity-100 motion-reduce:transition-none max-lg:size-7"
        :tabindex="tabindex"
        :aria-pressed="starred"
        :aria-label="starred ? 'Remove from favourites' : 'Add to favourites'"
        @click="$emit('toggle')"
      >
        <Star class="size-3.5" :class="starred ? 'fill-current' : ''" aria-hidden="true" />
      </ElfButton>
    </ElfTooltipTrigger>
    <ElfTooltipContent>{{ starred ? 'Remove from favourites' : 'Add to favourites' }}</ElfTooltipContent>
  </ElfTooltip>
</template>
