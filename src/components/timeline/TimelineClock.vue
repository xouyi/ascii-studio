<script setup lang="ts">
import { computed } from 'vue'
import { transport } from '../../composables/useAudioTimeline'
import { formatTime } from './timelineMath'

// Its own component so the few-times-a-second time updates re-render only this text. Shows the position inside the
// kept range and the kept length: the numbers of what an export will contain.
const props = defineProps<{ duration: number }>()
const now = computed(() => formatTime(transport.time.value, 1))
const total = computed(() => formatTime(props.duration, 1))
</script>

<template>
  <output class="inline-flex items-baseline gap-1 whitespace-nowrap text-xs tabular-nums text-muted-foreground" aria-label="Playhead position and length">
    <span class="text-foreground">{{ now }}</span>
    <span aria-hidden="true">/</span>
    <span>{{ total }}</span>
  </output>
</template>
