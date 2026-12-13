<script setup lang="ts">
import { computed, ref } from 'vue'
import { ElfContextMenu, ElfContextMenuContent, ElfContextMenuItem, ElfContextMenuSeparator, ElfContextMenuShortcut, ElfContextMenuTrigger } from '@xouyi/elfui'
import { ArrowRightToLine } from '@lucide/vue'
import { MAX_REGIONS, MIN_REGION_LENGTH, moveRegion, resizeRegion, type RegionBase, type RegionKind } from '../../ascii/regions'
import { audioSpec, duplicateRegion, removeRegion, splitRegion, transport, updateRegion } from '../../composables/useAudioTimeline'
import { guideFor } from './snapGuide'
import { SNAP_PX, usePointerDrag, type DragBase } from './usePointerDrag'
import { formatTime } from './timelineMath'

// One block on the Look, Audio FX or Text lane. Pointer drags change the region through updateRegion, always computed from the
// values at drag start: body = move, left/right edge = resize. Snaps (Alt disables) to `targets`.
const props = defineProps<{
  /** A text region also has `text`: its first line is the block's label. */
  region: RegionBase & { text?: string }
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

// Whole class strings (Tailwind finds them by reading the source).
const TRACKS: Record<RegionKind, { title: string; what: string; border: string; on: string; off: string; icon: string }> = {
  look: { title: 'Look', what: 'look', border: 'border-track-look focus-visible:ring-track-look', on: 'z-[2] bg-track-look/50 ring-2 ring-track-look', off: 'bg-track-look/25', icon: 'text-track-look' },
  fx: { title: 'Audio FX', what: 'audio effects', border: 'border-track-fx focus-visible:ring-track-fx', on: 'z-[2] bg-track-fx/50 ring-2 ring-track-fx', off: 'bg-track-fx/25', icon: 'text-track-fx' },
  text: { title: 'Text', what: 'text', border: 'border-info focus-visible:ring-info', on: 'z-[2] bg-info/50 ring-2 ring-info', off: 'bg-info/25', icon: 'text-info' },
}
const track = computed(() => TRACKS[props.kind])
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
const title = computed(() => (props.kind === 'text' ? props.region.text?.split('\n')[0] : props.region.name) || track.value.title)
const label = computed(
  () => `${title.value}, ${track.value.what}, starts ${formatTime(props.origin + props.region.start, 1)}, length ${formatTime(length.value, 1)}${props.region.toEnd ? ', to the end' : ''}${props.region.enabled ? '' : ', off'}`,
)

type Part = 'body' | 'left' | 'right'
interface Drag extends DragBase {
  part: Part
  orig: { start: number; end: number }
}
/** The part being dragged once the drag really moves (drives the time label). */
const dragPart = ref<Part | null>(null)
const dragText = computed(() => (dragPart.value === 'body' ? formatTime(props.origin + props.region.start, 1) : dragPart.value ? formatTime(length.value, 1) : ''))

function apply(d: Drag) {
  const dt = (d.lastX - d.x0) / props.pps
  const tg = d.alt ? [] : props.targets()
  const opts = { others: props.others(), targets: tg, threshold: d.alt ? 0 : SNAP_PX / props.pps, max: props.max }
  const r = d.part === 'body' ? moveRegion(d.orig, dt, opts) : resizeRegion(d.orig, d.part === 'left' ? 'start' : 'end', dt, opts)
  updateRegion(props.kind, props.region.id, { start: r.start, end: r.end })
  guideFor(d.part === 'body' ? [r.start, r.end] : d.part === 'left' ? [r.start] : [r.end], tg, props.origin)
}
function endDrag(d: Drag, revert: boolean) {
  dragPart.value = null
  if (d.moved) {
    if (revert) updateRegion(props.kind, props.region.id, { start: d.orig.start, end: d.orig.end })
    emit('drag', false)
  }
}
const { begin, move, up, cancel, lost, active } = usePointerDrag<Drag>({
  apply,
  start: (d) => {
    dragPart.value = d.part
    emit('drag', true)
  },
  end: endDrag,
})
function down(e: PointerEvent) {
  if (active()) return
  if (e.pointerType === 'mouse' && e.button !== 0) return
  const root = e.currentTarget as HTMLElement
  const part = ((e.target as HTMLElement).dataset?.part as Part | undefined) ?? 'body'
  emit('select', props.kind, props.region.id)
  root.focus({ preventScroll: true })
  begin(e, root, { part, orig: { start: props.region.start, end: props.end } })
  e.preventDefault()
}
// Context menu: the same actions as the region's inspector row and keys.
const list = computed(() => (props.kind === 'look' ? audioSpec.lookRegions : props.kind === 'fx' ? audioSpec.fxRegions : audioSpec.textRegions))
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
      track.border,
      selected ? track.on : track.off,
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
    <ArrowRightToLine v-if="region.toEnd" class="pointer-events-none absolute right-1 top-1/2 z-[2] size-3 -translate-y-1/2" :class="track.icon" aria-hidden="true" />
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
