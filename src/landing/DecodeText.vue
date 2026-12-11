<script setup lang="ts">
// Letters start as random ASCII and resolve left to right. The real text stays in the layout
// (invisible until resolved) so the size is reserved; the parent heading carries the aria-label.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

const props = withDefaults(defineProps<{ text: string; duration?: number }>(), { duration: 1000 })

const GLYPHS = '.:-=+*#%@/\\|<>[]{}01'
const words = computed(() => props.text.split(' ').map((w) => Array.from(w)))
const total = computed(() => props.text.replace(/ /g, '').length)

// Number of letters already resolved, and the current random glyph per letter.
const done = ref(0)
const noise = ref<string[]>([])
let raf = 0

function rand(): string {
  return GLYPHS[Math.floor(Math.random() * GLYPHS.length)]!
}

onMounted(() => {
  const n = total.value
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    done.value = n
    return
  }
  noise.value = Array.from({ length: n }, rand)
  const start = performance.now()
  let lastShuffle = 0
  const step = (now: number) => {
    const p = Math.min(1, (now - start) / props.duration)
    done.value = Math.floor(p * n)
    if (now - lastShuffle > 55) {
      lastShuffle = now
      noise.value = noise.value.map((_, i) => (i < done.value ? '' : rand()))
    }
    if (p < 1) raf = requestAnimationFrame(step)
    else {
      done.value = n
      raf = 0
    }
  }
  raf = requestAnimationFrame(step)
})

onBeforeUnmount(() => {
  if (raf) cancelAnimationFrame(raf)
})

function offset(wi: number): number {
  let o = 0
  for (let i = 0; i < wi; i++) o += words.value[i]!.length
  return o
}
</script>

<template>
  <span aria-hidden="true">
    <template v-for="(w, wi) in words" :key="wi">
      <span class="dt-word">
        <span v-for="(ch, ci) in w" :key="ci" class="dt-c">
          <span :class="{ 'dt-hide': offset(wi) + ci >= done }">{{ ch }}</span>
          <span v-if="offset(wi) + ci >= done" class="dt-fake">{{ noise[offset(wi) + ci] }}</span>
        </span>
      </span>
      <template v-if="wi < words.length - 1">{{ ' ' }}</template>
    </template>
  </span>
</template>

<style scoped>
.dt-word {
  display: inline-block;
  white-space: nowrap;
}
.dt-c {
  position: relative;
  display: inline-block;
}
.dt-hide {
  opacity: 0;
}
.dt-fake {
  position: absolute;
  left: 50%;
  top: 0;
  transform: translateX(-50%);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-weight: 400;
  color: var(--elf-primary);
  opacity: 0.8;
}
</style>
