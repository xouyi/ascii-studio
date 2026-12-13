<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Pcm } from '../../ascii/audio'
import { clipPcm, originalFull, originalPcm, peaksFor } from '../../composables/useAudioTimeline'

const peakOf = new WeakMap<Pcm, number>()
/** Loudest sample of the whole buffer, scanned once per buffer (a trim drag must not rescan it every frame). */
function wholePeak(p: Pcm): number {
  let v = peakOf.get(p)
  if (v === undefined) {
    v = 0
    for (const ch of p.channels) for (let i = 0; i < ch.length; i++) v = Math.max(v, Math.abs(ch[i]!))
    peakOf.set(p, v)
  }
  return v
}

// A waveform canvas for 'source' (the video's whole sound), 'original' (inside the trim) or a clip id, covering seconds [from, to] of that audio over `width` css px.
// Only the part inside the scrolled view ([visFrom, visTo] in content px; `x` is this block's left in content px)
// is drawn, so a long clip at high zoom stays a small canvas. Redrawn (once per frame at most) when the audio,
// range, size, zoom or visible window changes; nothing runs otherwise. Colour = the canvas's CSS `color`.
const props = defineProps<{
  source: string
  from: number
  to: number
  width: number
  height: number
  x: number
  visFrom: number
  visTo: number
}>()

const canvas = ref<HTMLCanvasElement | null>(null)
const a = computed(() => Math.max(0, Math.min(props.width, props.visFrom - props.x)))
const b = computed(() => Math.max(a.value, Math.min(props.width, props.visTo - props.x)))
const w = computed(() => b.value - a.value)
const pcm = computed(() => (props.source === 'original' ? originalPcm.value : props.source === 'source' ? originalFull.value : clipPcm.value.get(props.source)))

let raf = 0
function draw() {
  raf = 0
  const cv = canvas.value
  if (!cv) return
  const dpr = Math.min(window.devicePixelRatio || 1, 3)
  const cw = Math.max(1, Math.round(w.value * dpr))
  const ch = Math.max(1, Math.round(props.height * dpr))
  if (cv.width !== cw) cv.width = cw
  if (cv.height !== ch) cv.height = ch
  const ctx = cv.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, cw, ch)
  if (!pcm.value || w.value < 1 || props.width <= 0) return
  const bw = Math.max(1, Math.round(dpr))
  const buckets = Math.max(1, Math.floor(cw / bw))
  const span = props.to - props.from
  const t0 = props.from + (a.value / props.width) * span
  const t1 = props.from + (b.value / props.width) * span
  const peaks = peaksFor(props.source, buckets, t0, t1)
  ctx.fillStyle = getComputedStyle(cv).color
  const mid = ch / 2
  // Normalised to this clip's own loudest peak (quiet clips are not blown up past 12x).
  const peak = wholePeak(pcm.value)
  const gain = peak > 0.01 ? Math.min(12, 1 / peak) : 1
  const amp = mid * 0.96 * gain
  for (let i = 0; i < buckets; i++) {
    const lo = peaks[i * 2] ?? 0
    const hi = peaks[i * 2 + 1] ?? 0
    const y1 = Math.max(0, mid - Math.min(1, Math.max(0, hi)) * amp)
    const y2 = Math.min(ch, mid - Math.max(-1, Math.min(0, lo)) * amp)
    ctx.fillRect(i * bw, y1, bw, Math.max(Math.round(dpr), y2 - y1))
  }
}
function schedule() {
  if (!raf) raf = requestAnimationFrame(draw)
}
// Read-only watcher: it only schedules a canvas draw.
watch(() => [pcm.value, props.from, props.to, props.width, props.height, a.value, b.value] as const, schedule, { flush: 'post' })
onMounted(schedule)
onBeforeUnmount(() => {
  if (raf) cancelAnimationFrame(raf)
  raf = 0
})
</script>

<template>
  <canvas
    ref="canvas"
    class="pointer-events-none absolute top-0 block"
    :style="{ left: `${a}px`, width: `${w}px`, height: `${height}px` }"
    aria-hidden="true"
  />
</template>
