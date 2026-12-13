<script setup lang="ts">
import { computed, ref } from 'vue'
import type { TextRegion } from '../ascii/regions'
import { layoutText, measureWith } from '../ascii/textDraw'
import { TEXT_RANGES } from '../ascii/textStyle'
import { updateText } from '../composables/useAudioTimeline'
import { usePointerDrag, type DragBase } from './timeline/usePointerDrag'

// The dashed box over the preview for the selected overlay text: drag = move, corners = resize (size), arrow keys nudge. It is
// DOM on top of the picture (never part of an export) and sits on the picture's own rectangle (`w` x `h` CSS pixels).
const props = defineProps<{ region: TextRegion; w: number; h: number }>()

const CORNERS = [
  { id: 'nw', style: { left: '0%', top: '0%' }, cursor: 'cursor-nwse-resize' },
  { id: 'ne', style: { left: '100%', top: '0%' }, cursor: 'cursor-nesw-resize' },
  { id: 'sw', style: { left: '0%', top: '100%' }, cursor: 'cursor-nesw-resize' },
  { id: 'se', style: { left: '100%', top: '100%' }, cursor: 'cursor-nwse-resize' },
] as const
type Part = 'move' | (typeof CORNERS)[number]['id']
interface Drag extends DragBase {
  part: Part
  orig: { x: number; y: number; size: number }
  /** The picture's rectangle on screen when the drag began. */
  box: { left: number; top: number; w: number; h: number }
}

const wrap = ref<HTMLElement>()
const root = ref<HTMLElement>()
let probe: CanvasRenderingContext2D | null = null
/** The block's size from the same layout the renderer uses, so the box matches what is drawn. */
const layout = computed(() => {
  probe ??= document.createElement('canvas').getContext('2d')!
  return layoutText(props.region, props.w, props.h, measureWith(probe, props.region))
})
const style = computed(() => ({
  left: `${props.region.x}%`,
  top: `${props.region.y}%`,
  width: `${Math.max(layout.value.w, 24)}px`,
  height: `${Math.max(layout.value.h, 24)}px`,
  transform: `translate(-50%, -50%) rotate(${props.region.rotation}deg)`,
}))

function apply(d: Drag) {
  const id = props.region.id
  if (d.part === 'move') {
    updateText(id, { x: d.orig.x + ((d.lastX - d.x0) / d.box.w) * 100, y: d.orig.y + ((d.lastY - d.y0) / d.box.h) * 100 })
    return
  }
  // Scales about the block's centre: the size follows the pointer's distance from it (rotation does not change that distance).
  const cx = d.box.left + (d.orig.x / 100) * d.box.w
  const cy = d.box.top + (d.orig.y / 100) * d.box.h
  const d0 = Math.hypot(d.x0 - cx, d.y0 - cy)
  const k = d0 > 1 ? Math.hypot(d.lastX - cx, d.lastY - cy) / d0 : 1
  updateText(id, { size: Math.min(TEXT_RANGES.size[1], Math.max(TEXT_RANGES.size[0], d.orig.size * k)) })
}
const { begin, move, up, cancel, lost } = usePointerDrag<Drag>({
  apply,
  threshold: () => 0,
  end: (d, revert) => {
    if (revert) updateText(props.region.id, d.orig)
  },
})
function down(e: PointerEvent) {
  const el = root.value
  const rect = wrap.value?.getBoundingClientRect()
  if (!el || !rect || rect.width < 1 || (e.pointerType === 'mouse' && e.button !== 0)) return
  const part = ((e.target as HTMLElement).dataset?.part as Part | undefined) ?? 'move'
  el.focus({ preventScroll: true })
  const { x, y, size } = props.region
  begin(e, el, { part, orig: { x, y, size }, box: { left: rect.left, top: rect.top, w: rect.width, h: rect.height } })
  e.preventDefault()
}
function key(e: KeyboardEvent) {
  if (!e.key.startsWith('Arrow') || e.ctrlKey || e.metaKey || e.altKey) return
  e.preventDefault()
  const s = e.shiftKey ? 5 : 1
  const { x, y } = props.region
  updateText(props.region.id, { x: x + (e.key === 'ArrowLeft' ? -s : e.key === 'ArrowRight' ? s : 0), y: y + (e.key === 'ArrowUp' ? -s : e.key === 'ArrowDown' ? s : 0) })
}
</script>

<template>
  <div ref="wrap" class="pointer-events-none absolute inset-0 m-auto" :style="{ width: `${w}px`, height: `${h}px` }">
    <div
      ref="root"
      class="pointer-events-auto absolute cursor-move touch-none border border-dashed border-primary outline-none select-none focus-visible:ring-2 focus-visible:ring-ring"
      :style="style"
      tabindex="0"
      data-arrows
      role="group"
      aria-label="Text box: drag to move, arrow keys nudge"
      @pointerdown="down"
      @pointermove="move"
      @pointerup="up"
      @pointercancel="cancel"
      @lostpointercapture="lost"
      @keydown="key"
      @dblclick.stop
    >
      <span
        v-for="c in CORNERS"
        :key="c.id"
        :data-part="c.id"
        class="absolute grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center"
        :class="c.cursor"
        :style="c.style"
        aria-hidden="true"
      >
        <span class="pointer-events-none size-2.5 rounded-xs border border-background bg-primary" />
      </span>
    </div>
  </div>
</template>
