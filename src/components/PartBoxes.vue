<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { moveBox, patchSection, resizeBox, type Box, type Corner } from '../ascii/codePanel'
import { isTyping, overlayOpen } from '../composables/keys'
import { audioSpec } from '../composables/useAudioTimeline'
import { clearSelection, selectedBox, selectedPart, setCode } from '../composables/useCodePanel'
import { usePointerDrag, type DragBase } from './timeline/usePointerDrag'

// The boxes of the selected part over the preview: click selects, drag moves, corners resize, arrows nudge, Esc deselects (during a drag it puts the box back).
// DOM on top of the picture (never part of an export) on the picture's own rectangle (`w` x `h` CSS pixels); boxes are percent of the shown picture.
defineProps<{ w: number; h: number }>()

const CORNERS = [
  { id: 'nw', style: { left: '0%', top: '0%' }, cursor: 'cursor-nwse-resize' },
  { id: 'ne', style: { left: '100%', top: '0%' }, cursor: 'cursor-nesw-resize' },
  { id: 'sw', style: { left: '0%', top: '100%' }, cursor: 'cursor-nesw-resize' },
  { id: 'se', style: { left: '100%', top: '100%' }, cursor: 'cursor-nwse-resize' },
] as const
interface Drag extends DragBase { corner: Corner | null; part: number; idx: number; orig: Box; rect: { w: number; h: number } }

const wrap = ref<HTMLElement>()
const part = computed(() => (selectedPart.value === null ? null : audioSpec.code?.sections[selectedPart.value] ?? null))
const style = (b: Box) => ({ left: `${b.x}%`, top: `${b.y}%`, width: `${b.w}%`, height: `${b.h}%` })

function write(partIdx: number, idx: number, box: Box) {
  const sections = audioSpec.code?.sections
  const s = sections?.[partIdx]
  if (!sections || !s) return
  setCode({ sections: patchSection(sections, partIdx, { boxes: s.boxes.map((b, k) => (k === idx ? box : b)) }) })
}
const { begin, move, up, cancel, lost } = usePointerDrag<Drag>({
  threshold: () => 0, // the shared dead zone only looks at X, which would block a straight vertical drag
  apply: (d) => {
    const dx = ((d.lastX - d.x0) / d.rect.w) * 100
    const dy = ((d.lastY - d.y0) / d.rect.h) * 100
    write(d.part, d.idx, d.corner ? resizeBox(d.orig, d.corner, dx, dy) : moveBox(d.orig, dx, dy))
  },
  end: (d, revert) => { if (revert) write(d.part, d.idx, d.orig) },
})
function down(e: PointerEvent, idx: number) {
  const rect = wrap.value?.getBoundingClientRect()
  const p = part.value
  const box = p?.boxes[idx]
  if (!rect || rect.width < 1 || !box || selectedPart.value === null || (e.pointerType === 'mouse' && e.button !== 0)) return
  selectedBox.value = idx
  const el = e.currentTarget as HTMLElement
  el.focus({ preventScroll: true })
  const corner = ((e.target as HTMLElement).dataset?.part as Corner | undefined) ?? null
  begin(e, el, { corner, part: selectedPart.value, idx, orig: { ...box }, rect: { w: rect.width, h: rect.height } })
  e.preventDefault()
}
function key(e: KeyboardEvent, idx: number) {
  if (!e.key.startsWith('Arrow') || e.ctrlKey || e.metaKey || e.altKey || selectedPart.value === null) return
  const b = part.value?.boxes[idx]
  if (!b) return
  e.preventDefault()
  const s = e.shiftKey ? 5 : 1
  write(selectedPart.value, idx, moveBox(b, e.key === 'ArrowLeft' ? -s : e.key === 'ArrowRight' ? s : 0, e.key === 'ArrowUp' ? -s : e.key === 'ArrowDown' ? s : 0))
}
// A drag's own Escape (capture phase, stopPropagation) runs first and puts the box back; this one only deselects.
function esc(e: KeyboardEvent) {
  if (e.key === 'Escape' && !e.defaultPrevented && !isTyping(e.target) && !overlayOpen()) clearSelection()
}
onMounted(() => window.addEventListener('keydown', esc))
onBeforeUnmount(() => window.removeEventListener('keydown', esc))
</script>

<template>
  <div v-if="part" ref="wrap" class="pointer-events-none absolute inset-0 m-auto" :style="{ width: `${w}px`, height: `${h}px` }">
    <div
      v-for="(b, i) in part.boxes"
      :key="i"
      class="pointer-events-auto absolute cursor-move touch-none border border-dashed border-primary outline-none select-none focus-visible:ring-2 focus-visible:ring-ring"
      :class="[part.shape === 'ellipse' ? 'rounded-[50%]' : '', i === selectedBox ? 'bg-primary/10' : 'opacity-70']"
      :style="style(b)"
      :tabindex="i === selectedBox ? 0 : -1"
      data-arrows
      role="group"
      :aria-label="`${part.name} box ${i + 1}: drag to move, arrow keys nudge, Escape to finish`"
      @pointerdown="down($event, i)"
      @pointermove="move"
      @pointerup="up"
      @pointercancel="cancel"
      @lostpointercapture="lost"
      @keydown="key($event, i)"
      @dblclick.stop
    >
      <span class="pointer-events-none absolute -top-4 left-0 max-w-full truncate rounded-xs bg-background/80 px-1 text-[10px] leading-4 text-primary">{{ part.name }}</span>
      <template v-if="i === selectedBox">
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
      </template>
    </div>
  </div>
</template>
