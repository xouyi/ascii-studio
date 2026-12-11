<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { ElfContextMenu, ElfContextMenuContent, ElfContextMenuItem, ElfContextMenuSeparator, ElfContextMenuShortcut, ElfContextMenuTrigger } from '@xouyi/elfui'
import { ArrowRightToLine } from '@lucide/vue'
import { MAX_REGIONS, MIN_REGION_LENGTH, moveRegion, resizeRegion, type RegionBase, type RegionKind } from '../../ascii/regions'
import { audioSpec, duplicateRegion, removeRegion, splitRegion, transport, updateRegion } from '../../composables/useAudioTimeline'
import { clearSnapGuide, guideFor } from './snapGuide'
import { formatTime } from './timelineMath'

// One block on the Look or Audio FX lane. Pointer drags change the region through updateRegion, always computed from the
// values at drag start: body = move, left/right edge = resize. Snaps (Alt disables) to `targets`.
const props = defineProps<{
  region: RegionBase
  kind: RegionKind
  pps: number
  height: number
  selected: boolean
  /** Where the video's kept range starts on the ruler: the block is drawn at origin + start. */
  origin: number
  /** Where the region really ends now (s, engine time): the timeline's end for a region that lasts until the end. */
  end: number
  /** Latest end (s, engine time). */
  max: number
  /** Snap targets (s, engine time): playhead, 0, kept length, clip edges, the other kind's regions. */
  targets: () => number[]
  /** The other regions of the same kind. */
  others: () => { start: number; end: number }[]
}>()
const emit = defineEmits<{ select: [kind: RegionKind, id: string, user?: boolean]; drag: [active: boolean] }>()

const look = computed(() => props.kind === 'look')
/** Drawn only up to the timeline end (and not at all when it lies wholly beyond it). */
const shownEnd = computed(() => Math.min(props.end, props.max > 0 ? props.max : props.end))
const length = computed(() => props.end - props.region.start)
const shownLength = computed(() => shownEnd.value - props.region.start)
const visible = computed(() => shownLength.value > 0)
const left = computed(() => (props.origin + props.region.start) * props.pps)
const width = computed(() => Math.max(4, shownLength.value * props.pps))
const edgePx = computed(() => Math.min(10, Math.max(3, width.value / 3)))
const fadeInPx = computed(() => Math.min(width.value, props.region.fadeIn * props.pps))
const fadeOutPx = computed(() => Math.min(width.value, props.region.fadeOut * props.pps))
const title = computed(() => props.region.name || (look.value ? 'Look' : 'Audio FX'))
const label = computed(
  () => `${title.value}, ${look.value ? 'look' : 'audio effects'}, starts ${formatTime(props.origin + props.region.start, 1)}, length ${formatTime(length.value, 1)}${props.region.toEnd ? ', to the end' : ''}${props.region.enabled ? '' : ', off'}`,
)

type Part = 'body' | 'left' | 'right'
interface Drag {
  part: Part
  pid: number
  x0: number
  moved: boolean
  lastX: number
  alt: boolean
  orig: { start: number; end: number }
  el: HTMLElement
}
let drag: Drag | null = null
let raf = 0
/** The part being dragged once the drag really moves (drives the time label). */
const dragPart = ref<Part | null>(null)
const dragText = computed(() => (dragPart.value === 'body' ? formatTime(props.origin + props.region.start, 1) : dragPart.value ? formatTime(length.value, 1) : ''))
const SNAP_PX = 8
const START_PX = 3

function apply(d: Drag) {
  if (!d.moved && Math.abs(d.lastX - d.x0) < START_PX) return
  if (!d.moved) {
    d.moved = true
    dragPart.value = d.part
    emit('drag', true)
  }
  const dt = (d.lastX - d.x0) / props.pps
  const tg = d.alt ? [] : props.targets()
  const opts = { others: props.others(), targets: tg, threshold: d.alt ? 0 : SNAP_PX / props.pps, max: props.max }
  const r = d.part === 'body' ? moveRegion(d.orig, dt, opts) : resizeRegion(d.orig, d.part === 'left' ? 'start' : 'end', dt, opts)
  updateRegion(props.kind, props.region.id, { start: r.start, end: r.end })
  guideFor(d.part === 'body' ? [r.start, r.end] : d.part === 'left' ? [r.start] : [r.end], tg, props.origin)
}
function frame() {
  raf = 0
  if (drag) apply(drag)
}
function finish(revert: boolean) {
  const d = drag
  if (!d) return
  drag = null
  if (raf) cancelAnimationFrame(raf)
  raf = 0
  window.removeEventListener('keydown', onEsc, true)
  dragPart.value = null
  clearSnapGuide()
  if (d.moved) {
    if (revert) updateRegion(props.kind, props.region.id, { start: d.orig.start, end: d.orig.end })
    emit('drag', false)
  }
}
// Escape during a drag puts the values from its start back; the capture phase and stopPropagation keep the timeline's own Escape (deselect) out of it.
function onEsc(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !drag) return
  e.preventDefault()
  e.stopPropagation()
  const d = drag
  finish(true)
  try {
    if (d.el.hasPointerCapture?.(d.pid)) d.el.releasePointerCapture(d.pid)
  } catch {
    /* already released */
  }
}
function down(e: PointerEvent) {
  if (drag) return
  if (e.pointerType === 'mouse' && e.button !== 0) return
  const root = e.currentTarget as HTMLElement
  const part = ((e.target as HTMLElement).dataset?.part as Part | undefined) ?? 'body'
  emit('select', props.kind, props.region.id)
  root.focus({ preventScroll: true })
  try {
    root.setPointerCapture(e.pointerId)
  } catch {
    /* pointer already gone */
  }
  drag = { part, pid: e.pointerId, x0: e.clientX, moved: false, lastX: e.clientX, alt: e.altKey, orig: { start: props.region.start, end: props.end }, el: root }
  window.addEventListener('keydown', onEsc, true)
  e.preventDefault()
}
function move(e: PointerEvent) {
  const d = drag
  if (!d || e.pointerId !== d.pid) return
  d.lastX = e.clientX
  d.alt = e.altKey
  if (!raf) raf = requestAnimationFrame(frame)
}
function up(e: PointerEvent) {
  const d = drag
  if (!d || e.pointerId !== d.pid) return
  d.lastX = e.clientX
  d.alt = e.altKey
  if (raf) cancelAnimationFrame(raf)
  raf = 0
  apply(d)
  release(e)
  finish(false)
}
function cancel(e: PointerEvent) {
  const d = drag
  if (!d || e.pointerId !== d.pid) return
  release(e)
  finish(true)
}
function release(e: PointerEvent) {
  const el = e.currentTarget as HTMLElement | null
  if (el?.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId)
}
function lost(e: PointerEvent) {
  if (drag && e.pointerId === drag.pid) finish(false)
}
onBeforeUnmount(() => finish(false))

// Context menu: the same actions as the region's inspector row and keys.
const list = computed(() => (props.kind === 'look' ? audioSpec.lookRegions : audioSpec.fxRegions))
const full = computed(() => list.value.length >= MAX_REGIONS)
const canSplit = computed(() => {
  const t = transport.time.value
  return t >= props.region.start + MIN_REGION_LENGTH && t <= props.end - MIN_REGION_LENGTH && !full.value
})
function menu() {
  if (!props.selected) emit('select', props.kind, props.region.id)
}
function split() {
  if (splitRegion(props.kind, props.region.id, transport.time.value)) emit('select', props.kind, props.region.id, false)
}
function dup() {
  const id = duplicateRegion(props.kind, props.region.id)
  if (id) emit('select', props.kind, id, false)
}

function key(e: KeyboardEvent) {
  if (e.target !== e.currentTarget) return
  if (e.key === 'Enter') {
    e.preventDefault()
    emit('select', props.kind, props.region.id)
  }
}
</script>

<template>
  <ElfContextMenu v-if="visible">
  <ElfContextMenuTrigger as-child>
  <div
    class="absolute top-1 touch-none select-none overflow-hidden rounded-md border text-foreground outline-none focus-visible:ring-2"
    :class="[
      look ? 'border-track-look focus-visible:ring-track-look' : 'border-track-fx focus-visible:ring-track-fx',
      selected ? (look ? 'z-[2] bg-track-look/50 ring-2 ring-track-look' : 'z-[2] bg-track-fx/50 ring-2 ring-track-fx') : look ? 'bg-track-look/25' : 'bg-track-fx/25',
      region.enabled ? '' : 'opacity-50',
    ]"
    :style="{ left: `${left}px`, width: `${width}px`, height: `${height - 8}px` }"
    role="button"
    tabindex="0"
    data-arrows
    :data-region-id="region.id"
    :data-region-kind="kind"
    :aria-label="label"
    :aria-pressed="selected"
    @pointerdown="down"
    @pointermove="move"
    @pointerup="up"
    @pointercancel="cancel"
    @lostpointercapture="lost"
    @keydown="key"
    @contextmenu="menu"
  >
    <svg class="pointer-events-none absolute inset-0 size-full" aria-hidden="true">
      <polygon v-if="fadeInPx > 1" class="fill-background/50" :points="`0,0 ${fadeInPx},0 0,${height - 8}`" />
      <polygon v-if="fadeOutPx > 1" class="fill-background/50" :points="`${width},0 ${width - fadeOutPx},0 ${width},${height - 8}`" />
    </svg>
    <span class="pointer-events-none absolute inset-y-0 flex items-center truncate text-[10px] leading-4 font-medium" :style="{ left: `${edgePx + 2}px`, right: `${edgePx + 2}px` }">{{ title }}</span>
    <span
      v-if="dragText"
      class="pointer-events-none absolute left-1/2 top-1/2 z-[4] -translate-x-1/2 -translate-y-1/2 rounded bg-background/90 px-1.5 py-0.5 text-[10px] tabular-nums shadow-sm"
      aria-hidden="true"
    >
      {{ dragText }}
    </span>
    <ArrowRightToLine v-if="region.toEnd" class="pointer-events-none absolute right-1 top-1/2 z-[2] size-3 -translate-y-1/2" :class="look ? 'text-track-look' : 'text-track-fx'" aria-hidden="true" />
    <div data-part="left" class="absolute inset-y-0 left-0 z-[3] cursor-ew-resize border-l-2 border-transparent hover:border-foreground/70 hover:bg-foreground/15" :style="{ width: `${edgePx}px` }" />
    <div data-part="right" class="absolute inset-y-0 right-0 z-[3] cursor-ew-resize border-r-2 border-transparent hover:border-foreground/70 hover:bg-foreground/15" :style="{ width: `${edgePx}px` }" />
  </div>
  </ElfContextMenuTrigger>
  <ElfContextMenuContent class="w-52">
    <ElfContextMenuItem :disabled="!canSplit" @select="split">Split at playhead<ElfContextMenuShortcut>S</ElfContextMenuShortcut></ElfContextMenuItem>
    <ElfContextMenuItem :disabled="full" @select="dup">Duplicate<ElfContextMenuShortcut>Ctrl+D</ElfContextMenuShortcut></ElfContextMenuItem>
    <ElfContextMenuSeparator />
    <ElfContextMenuItem variant="destructive" @select="removeRegion(kind, region.id)">Delete<ElfContextMenuShortcut>Del</ElfContextMenuShortcut></ElfContextMenuItem>
  </ElfContextMenuContent>
  </ElfContextMenu>
</template>
