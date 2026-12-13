<script setup lang="ts">
import { ref } from 'vue'
import type { Pt, Quad } from '../ascii/portal'
import { drawPortal } from '../ascii/portalDraw'
import { PREVIEW_PIXELS } from '../ascii/preview'
import type { FrameSource } from '../ascii/source'

// The camera picture laid over the ASCII preview with a hole where the portal window is. It sits on the
// picture's own rectangle (`w` x `h` CSS pixels) and is drawn by the stage on every preview frame.
const props = defineProps<{ source: FrameSource; w: number; h: number; color: string }>()
const el = ref<HTMLCanvasElement>()

/** `tips`: the tracked fingertips, drawn as small dots so it is visible that the hands are seen (on screen only, never in a photo or recording). */
function draw(quad: Quad | null, tips: Pt[] = []) {
  const c = el.value
  if (!c || props.w < 1 || props.h < 1) return
  const k = Math.min(window.devicePixelRatio || 1, Math.sqrt(PREVIEW_PIXELS / (props.w * props.h)))
  const pw = Math.max(1, Math.round(props.w * k))
  const ph = Math.max(1, Math.round(props.h * k))
  if (c.width !== pw || c.height !== ph) {
    c.width = pw
    c.height = ph
  }
  const ctx = c.getContext('2d')!
  ctx.clearRect(0, 0, pw, ph)
  drawPortal(ctx, pw, ph, props.source, quad, props.color)
  ctx.fillStyle = props.color
  for (const p of tips) {
    ctx.beginPath()
    ctx.arc(p.x * pw, p.y * ph, Math.max(3, pw / 160), 0, Math.PI * 2)
    ctx.fill()
  }
}
defineExpose({ draw })
</script>

<template>
  <canvas ref="el" class="pointer-events-none absolute inset-0 m-auto" :style="{ width: `${w}px`, height: `${h}px` }" aria-hidden="true" />
</template>
