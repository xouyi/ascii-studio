<script setup lang="ts">
import { ref } from 'vue'

// Two aligned images of one frame: the original on the left of the divider, the ASCII render on the right.
// The divider is a slider (pointer drag, arrow keys, Home and End).
const props = defineProps<{ before: string; after: string; width: number; height: number }>()

const pos = ref(50)
const box = ref<HTMLElement | null>(null)
const dragging = ref(false)

function setFromX(clientX: number) {
  const r = box.value?.getBoundingClientRect()
  if (!r || r.width === 0) return
  pos.value = Math.round(Math.min(100, Math.max(0, ((clientX - r.left) / r.width) * 100)) * 10) / 10
}
function down(e: PointerEvent) {
  if (e.button !== 0) return
  dragging.value = true
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  setFromX(e.clientX)
}
function move(e: PointerEvent) {
  if (dragging.value) setFromX(e.clientX)
}
function up() {
  dragging.value = false
}
function key(e: KeyboardEvent) {
  const step = e.shiftKey ? 10 : 2
  const next =
    e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? pos.value - step
    : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? pos.value + step
    : e.key === 'Home' ? 0
    : e.key === 'End' ? 100
    : null
  if (next === null) return
  e.preventDefault()
  pos.value = Math.min(100, Math.max(0, next))
}
</script>

<template>
  <div
    ref="box"
    class="cmp relative select-none overflow-hidden rounded-xl border border-border bg-card"
    :style="{ aspectRatio: `${props.width} / ${props.height}` }"
    @pointerdown="down"
    @pointermove="move"
    @pointerup="up"
    @pointercancel="up"
  >
    <img :src="props.after" :width="props.width" :height="props.height" alt="The same frame as ASCII art" class="absolute inset-0 size-full object-cover" draggable="false" loading="lazy" decoding="async" />
    <img
      :src="props.before"
      :width="props.width"
      :height="props.height"
      alt="The original picture"
      class="absolute inset-0 size-full object-cover"
      :style="{ clipPath: `inset(0 ${100 - pos}% 0 0)` }"
      draggable="false"
      loading="lazy"
      decoding="async"
    />
    <span class="tag left-2">Original</span>
    <span class="tag right-2">ASCII</span>
    <div class="divider" :style="{ left: `${pos}%` }">
      <span
        class="knob"
        role="slider"
        tabindex="0"
        aria-label="Compare original and ASCII"
        aria-valuemin="0"
        aria-valuemax="100"
        :aria-valuenow="Math.round(pos)"
        :aria-valuetext="`Original ${Math.round(pos)} percent`"
        aria-orientation="horizontal"
        @keydown="key"
      >
        <svg viewBox="0 0 24 24" class="size-4" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 7-5 5 5 5M15 7l5 5-5 5" /></svg>
      </span>
    </div>
  </div>
</template>

<style scoped>
.cmp {
  cursor: ew-resize;
  touch-action: pan-y;
}
.tag {
  position: absolute;
  top: 0.5rem;
  padding: 0.125rem 0.5rem;
  border-radius: 9999px;
  background: color-mix(in oklab, var(--elf-background) 75%, transparent);
  font-size: 0.75rem;
  line-height: 1.25rem;
  color: var(--elf-foreground);
  pointer-events: none;
}
.divider {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  margin-left: -1px;
  background: var(--elf-primary);
  pointer-events: none;
}
.knob {
  position: absolute;
  top: 50%;
  left: 50%;
  display: grid;
  place-items: center;
  width: 2.75rem;
  height: 2.75rem;
  transform: translate(-50%, -50%);
  border-radius: 9999px;
  border: 2px solid var(--elf-primary);
  background: var(--elf-background);
  color: var(--elf-primary);
  pointer-events: auto;
  cursor: ew-resize;
  touch-action: none;
}
.knob:focus-visible {
  outline: 2px solid var(--elf-ring, var(--elf-primary));
  outline-offset: 3px;
}
@media (pointer: fine) {
  .knob {
    width: 2rem;
    height: 2rem;
  }
}
</style>
