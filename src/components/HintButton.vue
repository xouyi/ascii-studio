<script setup lang="ts">
import { ref } from 'vue'
import { ElfHoverCard, ElfHoverCardContent, ElfHoverCardTrigger } from '@xouyi/elfui'
import { CircleAlert } from '@lucide/vue'
import { LOOK_HINTS } from '../ascii/lookHints'

const props = defineProps<{ hint: string; label: string }>()

// Hover card: it opens on pointer hover and on keyboard focus by itself. It ignores touch, so a click (a tap) opens it too;
// a tap outside or Escape closes it. A popover would need our own hover handling and would pull focus into the card.
const open = ref(false)
// The clip is optional: when it fails to load, only the sentence stays.
const failed = ref(false)
</script>

<template>
  <ElfHoverCard v-model:open="open" :open-delay="250" :close-delay="80">
    <ElfHoverCardTrigger as-child>
      <button
        type="button"
        data-hint-button
        :aria-label="`What ${label} does`"
        class="relative -my-0.5 inline-flex size-4 shrink-0 cursor-help items-center justify-center rounded-full text-muted-foreground/70 outline-none transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-lg:after:absolute max-lg:after:-inset-3 max-lg:after:content-['']"
        @click="open = true"
        @dblclick.stop
      >
        <CircleAlert class="size-3.5" aria-hidden="true" />
      </button>
    </ElfHoverCardTrigger>
    <ElfHoverCardContent data-hint-card side="top" class="grid w-[280px] gap-2 p-2">
      <!-- Fixed box: the card keeps its size while the clip loads. The video exists only while the card is open. -->
      <div v-if="!failed" class="aspect-[4/5] w-full overflow-hidden rounded-md bg-muted">
        <video
          class="size-full object-cover"
          :src="`/hints/${props.hint}.mp4`"
          :poster="`/hints/${props.hint}.jpg`"
          muted
          loop
          playsinline
          autoplay
          preload="none"
          aria-hidden="true"
          @error="failed = true"
        />
      </div>
      <p class="px-0.5 text-xs leading-snug text-muted-foreground">{{ LOOK_HINTS[props.hint] }}</p>
    </ElfHoverCardContent>
  </ElfHoverCard>
</template>
