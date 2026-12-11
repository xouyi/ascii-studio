<script setup lang="ts">
import { computed } from 'vue'
import { nearestFrame, type Thumbs } from './clipThumbs'

// A strip of preview frames behind a block's label: tiles one inner height wide (times the frame's aspect), each showing the
// cached frame nearest to the source time at its centre (`t0` = the source time at the block's left edge; null = a picture,
// one frame repeated). A faint wash keeps the label readable. Decoration only: it never takes the pointer.
const props = defineProps<{ thumbs: Thumbs | null; width: number; height: number; pps: number; t0: number | null }>()

const MAX_TILES = 40
const ready = computed(() => !!props.thumbs && props.thumbs.frames.length > 0 && props.width > 0 && props.height > 0)
// Wide blocks stretch their tiles rather than grow past MAX_TILES.
const tileW = computed(() => Math.max(1, props.height * (props.thumbs?.aspect ?? 1), props.width / MAX_TILES))
const single = computed(() => props.t0 === null || (props.thumbs?.frames.length ?? 0) === 1)
const bg = computed(() => (single.value ? (props.thumbs?.frames[0]?.url ?? '') : ''))
const tiles = computed(() => {
  const th = props.thumbs
  if (!th || single.value) return []
  const n = Math.min(MAX_TILES, Math.ceil(props.width / tileW.value))
  const out: string[] = []
  for (let i = 0; i < n; i++) out.push(nearestFrame(th, props.t0! + ((i + 0.5) * tileW.value) / props.pps) ?? '')
  return out
})
</script>

<template>
  <div v-if="ready" class="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]" aria-hidden="true">
    <div v-if="single" class="absolute inset-0 bg-repeat-x" :style="{ backgroundImage: `url('${bg}')`, backgroundSize: `${tileW}px 100%` }" />
    <div v-else class="flex h-full">
      <img v-for="(u, i) in tiles" :key="i" :src="u" class="h-full shrink-0 object-cover" :style="{ width: `${tileW}px` }" draggable="false" alt="" />
    </div>
    <div class="absolute inset-0 bg-background/40" />
  </div>
</template>
