<script setup lang="ts">
import { ref } from 'vue'
import type { Pt, Quad } from '../ascii/portal'
import { drawMasked, drawPortal, type MaskMode } from '../ascii/portalDraw'
import { PREVIEW_PIXELS } from '../ascii/preview'
import type { Mask } from '../ascii/segmenter'
import type { FrameSource } from '../ascii/source'

// The camera picture laid over the ASCII preview with a hole where the portal window is. It sits on the
// picture's own rectangle (`w` x `h` CSS pixels) and is drawn by the stage on every preview frame.
const props = defineProps<{ source: FrameSource; w: number; h: number; color: string }>()
const el = ref<HTMLCanvasElement>()

/** Sizes and clears the canvas; null when it is not there yet. */
function prepare() {
  const c = el.value
  if (!c || props.w < 1 || props.h < 1) return null
  const k = Math.min(window.devicePixelRatio || 1, Math.sqrt(PREVIEW_PIXELS / (props.w * props.h)))
  const pw = Math.max(1, Math.round(props.w * k))
  const ph = Math.max(1, Math.round(props.h * k))
  if (c.width !== pw || c.height !== ph) {
    c.width = pw
    c.height = ph
  }
  const ctx = c.getContext('2d')!
  ctx.clearRect(0, 0, pw, ph)
  return { ctx, pw, ph }
}

/** `tips`: the tracked fingertips, drawn as small dots so it is visible that the hands are seen (on screen only, never in a photo or recording). */
function draw(quad: Quad | null, tips: Pt[] = []) {
  const p0 = prepare()
  if (!p0) return
  const { ctx, pw, ph } = p0
  drawPortal(ctx, pw, ph, props.source, quad, props.color)
  ctx.fillStyle = props.color
  for (const p of tips) {
    ctx.beginPath()
    ctx.arc(p.x * pw, p.y * ph, Math.max(3, pw / 160), 0, Math.PI * 2)
    ctx.fill()
  }
}
/** The Mask picture: `crop` is the shown part of the `bw` x `bh` camera frame. */
function drawMask(mask: Mask, mode: MaskMode, crop: { x: number; y: number; w: number; h: number }, bw: number, bh: number) {
  const p0 = prepare()
  if (p0) drawMasked(p0.ctx, p0.pw, p0.ph, props.source, mask, mode, crop, bw, bh)
}
defineExpose({ draw, drawMask })
</script>

<template>
  <canvas ref="el" class="pointer-events-none absolute inset-0 m-auto" :style="{ width: `${w}px`, height: `${h}px` }" aria-hidden="true" />
</template>
