<script setup lang="ts">
// Decorative live ASCII field: a flowing wave pattern drawn as characters from a density ramp.
// Cheap by design: glyphs come from a pre-rendered sprite sheet and only the cells whose
// character changed since the last frame are redrawn.
import { onBeforeUnmount, onMounted, ref } from 'vue'

const RAMP = ' .:-=+*#%@'
const TOP = RAMP.length - 1

const canvas = ref<HTMLCanvasElement | null>(null)

let ctx: CanvasRenderingContext2D | null = null
let atlas: HTMLCanvasElement | null = null
// Everything below is in device pixels.
let cw = 10
let rh = 17
let cols = 0
let rows = 0
let dpr = 1
/** What each cell shows now: ramp index, plus 16 when drawn in the pointer colour; -1 = unknown. */
let shown = new Int8Array(0)
let colWave = new Float32Array(0)
let rowFade = new Float32Array(0)
let visible = false
let raf = 0
let reduced = false
let ro: ResizeObserver | null = null
let io: IntersectionObserver | null = null
// Pointer inside the canvas; strength decays when it stops.
let px = -9999
let py = -9999
let strength = 0
let target = 0

function resolveColor(el: HTMLElement, token: string): string {
  el.style.color = `var(${token})`
  const c = getComputedStyle(el).color
  el.style.color = ''
  return c
}

/** Sprite sheet: one row of glyphs in the base colour, one in the pointer colour, brightness baked in. */
function buildAtlas(el: HTMLCanvasElement, cssCell: number) {
  const a = document.createElement('canvas')
  a.width = cw * (TOP + 1)
  a.height = rh * 2
  const g = a.getContext('2d')
  if (!g) return null
  g.font = `${Math.round(cssCell * 1.15 * dpr)}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  const colors = [resolveColor(el, '--elf-muted-foreground'), resolveColor(el, '--elf-primary')]
  for (let k = 0; k < 2; k++) {
    g.fillStyle = colors[k]!
    for (let i = 1; i <= TOP; i++) {
      g.globalAlpha = Math.min(1, 0.08 + (i / TOP) * 0.38 + k * 0.4)
      g.fillText(RAMP[i]!, i * cw + cw / 2, k * rh + rh / 2)
    }
  }
  return a
}

function resize() {
  const el = canvas.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (rect.width < 1 || rect.height < 1) return
  dpr = Math.min(window.devicePixelRatio || 1, 1.5)
  el.width = Math.round(rect.width * dpr)
  el.height = Math.round(rect.height * dpr)
  ctx = el.getContext('2d')
  if (!ctx) return
  // Fewer, larger cells on phones.
  const cssCell = rect.width < 640 ? 13 : 10
  cw = Math.max(4, Math.round(cssCell * dpr))
  rh = Math.round(cw * 1.7)
  cols = Math.ceil(el.width / cw)
  rows = Math.ceil(el.height / rh)
  shown = new Int8Array(cols * rows).fill(-1)
  colWave = new Float32Array(cols)
  rowFade = new Float32Array(rows)
  // Fades towards the bottom of the screen, so the page content below stays calm.
  for (let r = 0; r < rows; r++) rowFade[r] = 1 - 0.45 * (r / Math.max(1, rows - 1))
  atlas = buildAtlas(el, cssCell)
  draw(performance.now() / 1000)
}

function draw(t: number) {
  if (!ctx || !atlas || cols === 0) return
  const g = ctx
  for (let c = 0; c < cols; c++) colWave[c] = Math.sin(c * 0.11 + t * 0.5)
  const hasPointer = strength > 0.01
  const sig2 = 2 * (90 * dpr) * (90 * dpr)
  const ringK = 0.09 / dpr
  for (let r = 0; r < rows; r++) {
    const y = r * rh
    const cy = y + rh / 2
    const rowB = r * 0.2 - t * 0.35
    const base = r * cols
    for (let c = 0; c < cols; c++) {
      const a = colWave[c]!
      const w = Math.sin((c + r) * 0.07 + t * 0.25 + a * 1.5)
      let v = ((a + Math.sin(rowB + c * 0.04) + w) / 3) * 0.5 + 0.5
      let hot = 0
      if (hasPointer) {
        const dx = c * cw + cw / 2 - px
        const dy = cy - py
        const d2 = dx * dx + dy * dy
        if (d2 < sig2 * 4) {
          const boost = Math.exp(-d2 / sig2) * strength * (0.6 + 0.4 * Math.sin(Math.sqrt(d2) * ringK - t * 6))
          v += boost * 0.7
          if (boost > 0.18) hot = 1
        }
      }
      const i = v <= 0 ? 0 : v >= 1 ? TOP : Math.floor(v * TOP)
      const key = i | (hot << 4)
      if (shown[base + c] === key) continue
      shown[base + c] = key
      const x = c * cw
      g.clearRect(x, y, cw, rh)
      if (i > 0) {
        g.globalAlpha = rowFade[r]!
        g.drawImage(atlas, i * cw, hot * rh, cw, rh, x, y, cw, rh)
      }
    }
  }
}

function frame(now: number) {
  raf = 0
  if (!visible || document.hidden) return
  raf = requestAnimationFrame(frame)
  strength += (target - strength) * 0.08
  target *= 0.985
  draw(now / 1000)
}

function sync() {
  const run = visible && !document.hidden && !reduced
  if (run && !raf) raf = requestAnimationFrame(frame)
  else if (!run && raf) {
    cancelAnimationFrame(raf)
    raf = 0
  }
}

function onPointer(e: PointerEvent) {
  if (reduced || !canvas.value) return
  const rect = canvas.value.getBoundingClientRect()
  px = (e.clientX - rect.left) * dpr
  py = (e.clientY - rect.top) * dpr
  target = 1
  if (strength < 0.3) strength = 0.3
}

onMounted(() => {
  const el = canvas.value
  if (!el) return
  reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  resize()
  ro = new ResizeObserver(resize)
  ro.observe(el)
  io = new IntersectionObserver((entries) => {
    visible = entries.some((e) => e.isIntersecting)
    sync()
  })
  io.observe(el)
  document.addEventListener('visibilitychange', sync)
  window.addEventListener('pointermove', onPointer, { passive: true })
  window.addEventListener('pointerdown', onPointer, { passive: true })
})

onBeforeUnmount(() => {
  if (raf) cancelAnimationFrame(raf)
  raf = 0
  ro?.disconnect()
  io?.disconnect()
  document.removeEventListener('visibilitychange', sync)
  window.removeEventListener('pointermove', onPointer)
  window.removeEventListener('pointerdown', onPointer)
})
</script>

<template>
  <canvas ref="canvas" class="ascii-field" aria-hidden="true" />
</template>

<style scoped>
.ascii-field {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
</style>
