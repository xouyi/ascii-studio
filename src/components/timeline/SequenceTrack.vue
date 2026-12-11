<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { ElfButton, ElfContextMenu, ElfContextMenuContent, ElfContextMenuItem, ElfContextMenuRadioGroup, ElfContextMenuRadioItem, ElfContextMenuSeparator, ElfContextMenuShortcut, ElfContextMenuSub, ElfContextMenuSubContent, ElfContextMenuSubTrigger, ElfContextMenuTrigger, ElfPopover, ElfPopoverContent, ElfPopoverTrigger, ElfSlider, ElfToggleGroup, ElfToggleGroupItem, ElfTooltip, ElfTooltipContent, ElfTooltipTrigger } from '@xouyi/elfui'
import { ArrowLeftRight, Blend, Image as ImageIcon, Film, Moon } from '@lucide/vue'
import { MAX_IMAGE_LENGTH, MAX_TRANSITION, MIN_CLIP_LENGTH, MIN_IMAGE_LENGTH, MIN_TRANSITION, SEQ_MOTIONS, TRANSITION_KINDS, type SeqMotion, type TransitionKind } from '../../ascii/sequenceTimeline'
import { fitLengthOf, canSpreadFrom } from './sequenceFit'
import { sequenceActions, sequenceState, type SeqClipView } from '../../composables/useSequence'
import { requestThumbs } from './clipThumbs'
import ThumbStrip from './ThumbStrip.vue'
import { clearSnapGuide, guideFor } from './snapGuide'
import { formatTime, snapValue } from './timelineMath'

// The picture track of a sequence: one block per clip (name, kind), a small button on every boundary for its transition.
// Dragging a block's body (mouse or pen) reorders it; dragging its right edge sets a picture's length, or a GIF's / video's out point, its left edge the in point; In, Out and the other actions are
// in the inspector row. Drag maths are computed from the values at drag start (nothing accumulates).
const props = defineProps<{
  pps: number
  height: number
  /** Every selected clip (the primary one included). */
  selectedIds: string[]
  locked: boolean
  /** Snap targets (s on the timeline) for a right-edge drag: the audio clips' edges, the playhead. */
  targets?: () => number[]
}>()
// `toggle`: Shift / Ctrl / Cmd held, the click adds or removes the clip from the selection.
const emit = defineEmits<{ select: [id: string, toggle: boolean]; drag: [active: boolean] }>()

const clips = sequenceState.clips
const transitions = sequenceState.transitions
const LABEL: Record<TransitionKind, string> = { cut: 'Cut', crossfade: 'Crossfade', fade: 'Fade' }

type Mode = 'right' | 'left' | 'move'
interface Drag {
  mode: Mode
  clip: SeqClipView
  pid: number
  el: HTMLElement
  x0: number
  lastX: number
  moved: boolean
  /** Alt held: no snapping. */
  alt: boolean
  /** Where the whole sequence ended at the press (s). */
  end0: number
  /** 'move': the pointer's time at the press, and the block's index in the list. */
  t0: number
  from: number
}
/** The edge drag's preview: nothing is applied until release. `delta` = change of the length (s) after clamping and snapping. */
interface Preview {
  id: string
  edge: 'left' | 'right'
  delta: number
  /** What release applies. */
  length?: number
  trim?: { start: number; end: number }
}
let drag: Drag | null = null
let raf = 0
/** The clip whose edge is being dragged (shows its length). */
const dragging = ref<string | null>(null)
const preview = ref<Preview | null>(null)
/** A block being moved: how far it follows the pointer and where it would land (index among the other clips). */
const reorder = ref<{ id: string; dx: number; index: number } | null>(null)
const START_PX = 3
const SNAP_PX = 8
const MOVE_PX = 4

/** Preview frames per clip (made on the side from the clip's file; empty until they arrive). */
const thumbs = computed(() => {
  const m = new Map<string, ReturnType<typeof requestThumbs>>()
  for (const c of clips.value) {
    const f = sequenceActions.fileOf(c.id)
    if (f) m.set(c.id, requestThumbs(f, c.kind, c.native))
  }
  return m
})
/** The previewed change of clip `id`'s length (0 for others). */
const lenOf = (c: SeqClipView) => c.length + (preview.value?.id === c.id ? preview.value.delta : 0)
/** How far the preview moves a block / boundary that starts at `t` (everything after the dragged clip). */
const shiftAt = (t: number) => {
  const p = preview.value
  if (!p || p.delta === 0) return 0
  const dc = clips.value.find((x) => x.id === p.id)
  return dc && t > dc.start + 1e-9 ? p.delta : 0
}
const startOf = (c: SeqClipView) => c.start + shiftAt(c.start)
const width = (c: SeqClipView) => Math.max(2, lenOf(c) * props.pps)
const grab = (c: SeqClipView) => Math.max(6, Math.min(14, width(c) / 3))
const trimmable = (c: SeqClipView) => c.kind !== 'image'

/** The insertion line: the start of the clip the block would land before (or the end of the last one). */
const lineX = computed(() => {
  const r = reorder.value
  if (!r) return null
  const others = clips.value.filter((c) => c.id !== r.id)
  const at = r.index < others.length ? others[r.index]!.start : others.length ? others[others.length - 1]!.start + others[others.length - 1]!.length : 0
  const from = clips.value.findIndex((c) => c.id === r.id)
  return r.index === from ? null : at * props.pps
})

function slot(d: Drag, dx: number): number {
  const t = d.t0 + dx / props.pps
  let n = 0
  for (const c of clips.value) if (c.id !== d.clip.id && c.start + c.length / 2 < t) n++
  return n
}
function apply(d: Drag) {
  const dx = d.lastX - d.x0
  if (!d.moved && Math.abs(dx) < (d.mode === 'move' ? MOVE_PX : START_PX)) return
  if (!d.moved) {
    d.moved = true
    if (d.mode !== 'move') dragging.value = d.clip.id
    emit('drag', true)
  }
  const c = d.clip
  if (d.mode === 'move') {
    reorder.value = { id: c.id, dx, index: slot(d, dx) }
    return
  }
  let dt = dx / props.pps
  if (d.mode === 'left') {
    const start = Math.min(c.trimEnd - MIN_CLIP_LENGTH, Math.max(0, c.trimStart + dt))
    preview.value = { id: c.id, edge: 'left', delta: c.trimStart - start, trim: { start, end: c.trimEnd } }
    return
  }
  // The right edge snaps with this clip's own end or with the end of the whole sequence (both move with it), whichever is
  // closer to a target: that is how the pictures are made to end exactly with the audio.
  const own0 = c.start + c.length
  const end0 = d.end0
  const tg = d.alt ? [] : (props.targets?.() ?? [])
  if (tg.length) {
    const thr = SNAP_PX / props.pps
    const a = snapValue(own0 + dt, tg, thr)
    const b = snapValue(end0 + dt, tg, thr)
    const da = a === null ? Infinity : Math.abs(a - (own0 + dt))
    const db = b === null ? Infinity : Math.abs(b - (end0 + dt))
    if (a !== null && da <= db) dt = a - own0
    else if (b !== null) dt = b - end0
  }
  let used: number
  if (c.kind === 'image') {
    const len = Math.min(MAX_IMAGE_LENGTH, Math.max(MIN_IMAGE_LENGTH, c.length + dt))
    used = len - c.length
    preview.value = { id: c.id, edge: 'right', delta: used, length: len }
  } else {
    const out = Math.min(c.native, Math.max(c.trimStart + MIN_CLIP_LENGTH, c.trimEnd + dt))
    used = out - c.trimEnd
    preview.value = { id: c.id, edge: 'right', delta: used, trim: { start: c.trimStart, end: out } }
  }
  guideFor([own0 + used, end0 + used], tg)
}
/** Ends the drag; the move or the previewed edge is applied (once) only when `commit` is set. */
function finish(commit = false) {
  const d = drag
  if (!d) return
  drag = null
  clearSnapGuide()
  if (raf) cancelAnimationFrame(raf)
  raf = 0
  window.removeEventListener('keydown', onEsc, true)
  const r = reorder.value
  const p = preview.value
  dragging.value = null
  reorder.value = null
  preview.value = null
  if (d.moved) emit('drag', false)
  if (!commit) return
  if (d.mode === 'move') {
    if (r && r.index !== d.from) sequenceActions.moveTo(r.id, r.index)
  } else if (p) {
    if (p.length !== undefined) sequenceActions.setLength(p.id, p.length)
    else if (p.trim) sequenceActions.setTrim(p.id, p.trim.start, p.trim.end)
  }
}
function onEsc(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !drag) return
  e.preventDefault()
  e.stopPropagation()
  const d = drag
  finish()
  release(d)
}
function release(d: Drag) {
  try {
    if (d.el.hasPointerCapture?.(d.pid)) d.el.releasePointerCapture(d.pid)
  } catch {
    /* already released */
  }
}
function begin(e: PointerEvent, c: SeqClipView, mode: Mode, el: HTMLElement) {
  try {
    el.setPointerCapture(e.pointerId)
  } catch {
    /* pointer already gone */
  }
  const left = el.getBoundingClientRect().left
  drag = { mode, clip: c, pid: e.pointerId, el, x0: e.clientX, lastX: e.clientX, moved: false, alt: e.altKey, end0: clips.value.reduce((m, x) => Math.max(m, x.start + x.length), 0), t0: c.start + (e.clientX - left) / props.pps, from: clips.value.findIndex((x) => x.id === c.id) }
  window.addEventListener('keydown', onEsc, true)
}
const modifier = (e: PointerEvent) => e.shiftKey || e.ctrlKey || e.metaKey
/** A press on a handle: the edge drag. */
function down(e: PointerEvent, c: SeqClipView, mode: 'left' | 'right') {
  if (modifier(e)) {
    emit('select', c.id, true)
    e.stopPropagation()
    return
  }
  emit('select', c.id, false)
  if (drag || props.locked || (e.pointerType === 'mouse' && e.button !== 0)) return
  begin(e, c, mode, e.currentTarget as HTMLElement)
  e.preventDefault()
  e.stopPropagation()
}
/** A press on the block's body: selects, and with a mouse or pen starts a move (touch keeps scrolling the timeline). */
function bodyDown(e: PointerEvent, c: SeqClipView) {
  if (modifier(e)) {
    emit('select', c.id, true)
    return
  }
  emit('select', c.id, false)
  if (drag || props.locked || e.pointerType === 'touch' || (e.pointerType === 'mouse' && e.button !== 0)) return
  begin(e, c, 'move', e.currentTarget as HTMLElement)
}
// The block carries the move / up handlers for every drag (events from a captured handle bubble up to it).
function move(e: PointerEvent) {
  const d = drag
  if (!d || e.pointerId !== d.pid) return
  d.lastX = e.clientX
  d.alt = e.altKey
  if (!raf) {
    raf = requestAnimationFrame(() => {
      raf = 0
      if (drag) apply(drag)
    })
  }
}
function up(e: PointerEvent) {
  const d = drag
  if (!d || e.pointerId !== d.pid) return
  d.lastX = e.clientX
  d.alt = e.altKey
  if (raf) cancelAnimationFrame(raf)
  raf = 0
  // A cancelled pointer (pointercancel) must not move anything.
  if (e.type === 'pointercancel') {
    finish()
    release(d)
    return
  }
  apply(d)
  finish(true)
  release(d)
}
function lost(e: PointerEvent) {
  if (drag && e.pointerId === drag.pid) finish()
}
onBeforeUnmount(() => finish())

const blockStyle = (c: SeqClipView) => {
  const r = reorder.value
  const base = { left: `${startOf(c) * props.pps}px`, width: `${width(c)}px`, height: `${props.height - 8}px` }
  return r && r.id === c.id ? { ...base, transform: `translateX(${r.dx}px)`, zIndex: 9, opacity: 0.8 } : base
}

function setKind(index: number, kind: string | undefined, duration: number) {
  if (kind && (TRANSITION_KINDS as readonly string[]).includes(kind)) sequenceActions.setTransition(index, kind as TransitionKind, duration)
}
function setDuration(index: number, kind: TransitionKind, v?: number[]) {
  if (v?.[0] !== undefined) sequenceActions.setTransition(index, kind, v[0])
}
const tip = (i: number) => {
  const t = transitions.value[i]
  return t ? `${LABEL[t.kind]}${t.kind === 'cut' ? '' : ` ${t.effective.toFixed(1)} s`}` : ''
}
const allMatch = (t: { kind: TransitionKind; duration: number }) => transitions.value.every((x) => x.kind === t.kind && Math.abs(x.duration - t.duration) < 1e-6)
const isSel = (id: string) => props.selectedIds.includes(id)

// Context menu: the same actions as the inspector row and keys. A right click outside the selection selects the clip first.
const full = sequenceState.full
function onMenu(c: SeqClipView) {
  if (!isSel(c.id)) emit('select', c.id, false)
}
const targetsOf = (c: SeqClipView) => (isSel(c.id) ? props.selectedIds : [c.id])
const indexOf = (c: SeqClipView) => clips.value.findIndex((x) => x.id === c.id)
function dup(c: SeqClipView) {
  void sequenceActions.duplicate(c.id).then((id) => { if (id) emit('select', id, false) })
}
function del(c: SeqClipView) {
  const ids = targetsOf(c)
  if (ids.length > 1) sequenceActions.removeMany(ids)
  else sequenceActions.remove(c.id)
}
function fit(c: SeqClipView) {
  const len = fitLengthOf(c)
  if (len !== null) sequenceActions.setLength(c.id, len)
}
const hasTransitions = computed(() => transitions.value.length > 0)
</script>

<template>
  <div class="absolute inset-0">
    <ElfContextMenu v-for="c in clips" :key="c.id">
    <ElfContextMenuTrigger as-child>
    <div
      role="button"
      tabindex="0"
      :data-seq-id="c.id"
      class="absolute inset-y-1 select-none overflow-hidden rounded-md border bg-primary/25 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
      :class="[isSel(c.id) ? 'border-primary ring-1 ring-primary' : 'border-primary/60', locked ? '' : reorder?.id === c.id ? 'cursor-grabbing' : 'cursor-grab']"
      :style="blockStyle(c)"
      :aria-label="`${c.name}, ${formatTime(c.length, 1)}`"
      :aria-pressed="isSel(c.id)"
      @pointerdown="bodyDown($event, c)"
      @pointermove="move"
      @pointerup="up"
      @pointercancel="up"
      @lostpointercapture="lost"
      @keydown.enter.prevent="emit('select', c.id, false)"
      @contextmenu="onMenu(c)"
    >
      <ThumbStrip :thumbs="thumbs.get(c.id) ?? null" :width="width(c)" :height="height - 10" :pps="pps" :t0="c.kind === 'image' ? null : preview?.id === c.id && preview.trim ? preview.trim.start : c.trimStart" />
      <div class="pointer-events-none absolute inset-y-0 flex items-center gap-1 overflow-hidden px-2 text-[11px] font-medium" :style="{ left: trimmable(c) ? `${grab(c)}px` : 0, right: `${grab(c)}px` }">
        <ImageIcon v-if="c.kind === 'image'" class="size-3 shrink-0 opacity-70" aria-hidden="true" />
        <Film v-else class="size-3 shrink-0 opacity-70" aria-hidden="true" />
        <span class="truncate" :title="c.name">{{ c.name }}</span>
      </div>
      <span
        v-if="dragging === c.id"
        class="pointer-events-none absolute left-1/2 top-1/2 z-[3] -translate-x-1/2 -translate-y-1/2 rounded bg-background/90 px-1.5 py-0.5 text-[10px] tabular-nums shadow-sm"
        aria-hidden="true"
      >
        {{ formatTime(lenOf(c), 1) }}
      </span>
      <div
        v-if="trimmable(c)"
        class="group/h absolute inset-y-0 left-0 flex touch-none select-none items-stretch justify-start"
        :class="locked ? 'cursor-not-allowed opacity-60' : 'cursor-ew-resize'"
        :style="{ width: `${grab(c)}px` }"
        title="Drag to set the in point"
        @pointerdown="down($event, c, 'left')"
      >
        <span class="flex w-2 items-center justify-center rounded-l-[5px] bg-primary group-hover/h:brightness-110"><span class="h-3 w-px bg-primary-foreground/80" /></span>
      </div>
      <div
        class="group/h absolute inset-y-0 right-0 flex touch-none select-none items-stretch justify-end"
        :class="locked ? 'cursor-not-allowed opacity-60' : 'cursor-ew-resize'"
        :style="{ width: `${grab(c)}px` }"
        :title="c.kind === 'image' ? 'Drag to set the length' : 'Drag to set the out point'"
        @pointerdown="down($event, c, 'right')"
      >
        <span class="flex w-2 items-center justify-center rounded-r-[5px] bg-primary group-hover/h:brightness-110"><span class="h-3 w-px bg-primary-foreground/80" /></span>
      </div>
    </div>
    </ElfContextMenuTrigger>
    <ElfContextMenuContent class="w-56">
      <ElfContextMenuItem :disabled="locked || full" @select="sequenceActions.split(c.id)">Split at playhead<ElfContextMenuShortcut>S</ElfContextMenuShortcut></ElfContextMenuItem>
      <ElfContextMenuItem :disabled="locked || full" @select="dup(c)">Duplicate<ElfContextMenuShortcut>Ctrl+D</ElfContextMenuShortcut></ElfContextMenuItem>
      <template v-if="c.kind === 'image'">
        <ElfContextMenuItem :disabled="fitLengthOf(c) === null || locked" @select="fit(c)">Fit to audio</ElfContextMenuItem>
        <ElfContextMenuItem :disabled="!canSpreadFrom(c) || locked" @select="sequenceActions.spreadToAudio()">Spread all</ElfContextMenuItem>
        <ElfContextMenuSub>
          <ElfContextMenuSubTrigger :disabled="locked">Motion</ElfContextMenuSubTrigger>
          <ElfContextMenuSubContent>
            <ElfContextMenuRadioGroup :model-value="c.motion" @update:model-value="(v) => sequenceActions.setMotion(c.id, v as SeqMotion)">
              <ElfContextMenuRadioItem v-for="m in SEQ_MOTIONS" :key="m.value" :value="m.value">{{ m.label }}</ElfContextMenuRadioItem>
            </ElfContextMenuRadioGroup>
          </ElfContextMenuSubContent>
        </ElfContextMenuSub>
      </template>
      <ElfContextMenuSeparator />
      <ElfContextMenuItem :disabled="indexOf(c) <= 0 || locked" @select="sequenceActions.move(c.id, -1)">Move left</ElfContextMenuItem>
      <ElfContextMenuItem :disabled="indexOf(c) < 0 || indexOf(c) >= clips.length - 1 || locked" @select="sequenceActions.move(c.id, 1)">Move right</ElfContextMenuItem>
      <ElfContextMenuSeparator />
      <ElfContextMenuItem variant="destructive" :disabled="locked" @select="del(c)">Delete<ElfContextMenuShortcut>Del</ElfContextMenuShortcut></ElfContextMenuItem>
    </ElfContextMenuContent>
    </ElfContextMenu>

    <div v-if="lineX !== null" class="pointer-events-none absolute inset-y-0 z-[11] w-0.5 -translate-x-1/2 rounded-full bg-primary" :style="{ left: `${lineX}px` }" aria-hidden="true" />

    <template v-if="hasTransitions">
      <div v-for="t in transitions" :key="t.index" class="absolute top-0 z-10 flex -translate-x-1/2" :style="{ left: `${(t.at + shiftAt(t.at)) * pps}px` }">
        <ElfPopover>
          <ElfTooltip>
            <ElfTooltipTrigger as-child>
              <ElfPopoverTrigger as-child>
                <ElfButton
                  size="icon"
                  :variant="t.kind === 'cut' ? 'outline' : 'secondary'"
                  class="relative size-5 min-w-0 rounded-full border border-border bg-background p-0 shadow-sm hover:bg-accent"
                  :aria-label="`Transition after clip ${t.index + 1}: ${LABEL[t.kind]}`"
                  :disabled="locked"
                  @pointerdown.stop
                >
                  <ArrowLeftRight v-if="t.kind === 'cut'" class="size-3" />
                  <Blend v-else-if="t.kind === 'crossfade'" class="size-3" />
                  <Moon v-else class="size-3" />
                </ElfButton>
              </ElfPopoverTrigger>
            </ElfTooltipTrigger>
            <ElfTooltipContent>{{ tip(t.index) }}</ElfTooltipContent>
          </ElfTooltip>
          <ElfPopoverContent class="grid w-64 gap-3 p-3" side="top">
            <ElfToggleGroup
              type="single"
              variant="outline"
              size="sm"
              joined
              :model-value="t.kind"
              aria-label="Transition"
              @update:model-value="(v) => setKind(t.index, v as string | undefined, t.duration)"
            >
              <ElfToggleGroupItem v-for="k in TRANSITION_KINDS" :key="k" :value="k">{{ LABEL[k] }}</ElfToggleGroupItem>
            </ElfToggleGroup>
            <div class="flex items-center gap-3" :class="t.kind === 'cut' ? 'opacity-50' : ''">
              <span class="text-xs text-muted-foreground">Length</span>
              <ElfSlider
                :model-value="[t.duration]"
                :min="MIN_TRANSITION"
                :max="MAX_TRANSITION"
                :step="0.1"
                :disabled="t.kind === 'cut'"
                aria-label="Transition length"
                @update:model-value="(v) => setDuration(t.index, t.kind, v)"
              />
              <output class="w-10 shrink-0 text-right text-xs tabular-nums">{{ t.kind === 'cut' ? '-' : `${t.effective.toFixed(1)}s` }}</output>
            </div>
            <ElfButton v-if="transitions.length > 1" variant="ghost" size="sm" class="h-7 justify-self-start px-2 text-xs" :disabled="locked || allMatch(t)" @click="sequenceActions.setAllTransitions(t.kind, t.duration)">Apply to all</ElfButton>
          </ElfPopoverContent>
        </ElfPopover>
      </div>
    </template>
  </div>
</template>
