<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { ElfTooltip, ElfTooltipContent, ElfTooltipTrigger } from '@xouyi/elfui'
import { Repeat } from '@lucide/vue'
import { MIN_TRIM } from '../../ascii/edit'
import { MAX_LOOP_SECONDS } from '../../ascii/loopSource'
import { sequenceActions } from '../../composables/useSequence'
import { transport, videoTrim } from '../../composables/useAudioTimeline'
import { requestThumbs } from './clipThumbs'
import ThumbStrip from './ThumbStrip.vue'
import { clearSnapGuide, guideFor } from './snapGuide'
import { dragLoopLength, dragTrimHandle, formatTime, nudgeTrimHandle, passCount, passTargets } from './timelineMath'

// The kept part of the video on the "Video" track: a block from the trim start to the trim end with a handle on each
// side. Dragging a handle (pointer or arrow keys) calls transport.setTrim, which the app shell turns into a new trim
// (and moves the clips and the sound's cuts along, see shiftAudio); the picture shows the frame at the handle. The parts
// outside the block are drawn by the parent. All drag maths are computed from the values at drag start.
// After the block the video repeats until `loop` (the length of the whole project, engine seconds): dimmer blocks with a
// divider at every repeat and a Repeat icon where there is room. One handle (always the same element, so a drag survives the
// first step that turns the grip into the loop's end) drags that length; it is a slim grip right after the block's own end
// handle while there is no loop. All times here are engine seconds (0 = the first kept frame), drawn at `start + t`.
const props = defineProps<{
  pps: number
  /** Kept range in seconds of the whole source. */
  start: number
  end: number
  total: number
  label: string
  selected: boolean
  locked: boolean
  height: number
  /** Snap targets (s of the source) for a handle, without this block's own edges. */
  targets: () => number[]
  /** The length of the whole project when the video loops (> the kept length), else null. */
  loop: number | null
  /** Snap targets (engine seconds) for the loop's end: audio clip ends, the playhead. */
  loopTargets: () => number[]
}>()
const emit = defineEmits<{ select: []; drag: [active: boolean] }>()

type Edge = 'start' | 'end'
interface Drag {
  edge: Edge
  pid: number
  el: HTMLElement
  x0: number
  lastX: number
  alt: boolean
  moved: boolean
  orig: { start: number; end: number }
}
let drag: Drag | null = null
let raf = 0
const dragging = ref(false)
const SNAP_PX = 8
const START_PX = 3

// Preview frames of the open file (a GIF or a video), made on the side; the label and the length only change with the file.
const thumbs = computed(() => {
  void props.label
  const f = props.total > 0 ? sequenceActions.fileOf(null) : null
  return f ? requestThumbs(f, f.type === 'image/gif' || /\.gif$/i.test(f.name) ? 'gif' : 'video', props.total) : null
})
const left = computed(() => props.start * props.pps)
const width = computed(() => Math.max(2, (props.end - props.start) * props.pps))
const grab = computed(() => Math.max(8, Math.min(24, width.value / 2)))
const length = computed(() => formatTime(props.end - props.start, 1))

// ---- the loop
const keptLen = computed(() => props.end - props.start)
const loopOn = computed(() => props.loop !== null && props.loop > keptLen.value + 0.005)
const loopLen = computed(() => (loopOn.value ? props.loop! : keptLen.value))
const passPx = computed(() => keptLen.value * props.pps)
const loopLeft = computed(() => props.end * props.pps)
const loopWidth = computed(() => Math.max(2, (loopLen.value - keptLen.value) * props.pps))
/** The handle: the loop's right end, or the grip just after the kept block. */
const HANDLE_W = 12
const handleLeft = computed(() => (loopOn.value ? (props.start + loopLen.value) * props.pps - HANDLE_W : props.end * props.pps + 3))
/** A thin line at every repeat (the block's own start is the kept block's edge). Too dense to read below 5 px per pass. */
const dividers = computed(() => {
  const p = passPx.value
  if (!loopOn.value || p < 5) return undefined
  const line = 'color-mix(in oklab, var(--color-primary) 55%, transparent)'
  return { backgroundImage: `repeating-linear-gradient(to right, transparent 0, transparent ${p - 1}px, ${line} ${p - 1}px, ${line} ${p}px)` }
})
/** Repeat icons: one per repeat that is at least 28 px wide (the first 200 only; it is decoration). */
const icons = computed(() => {
  const p = passPx.value
  if (!loopOn.value || p < 28) return []
  const n = Math.min(200, passCount(keptLen.value, loopLen.value) - 1)
  const out: number[] = []
  for (let i = 0; i < n; i++) if (Math.min(p, loopWidth.value - i * p) >= 28) out.push(i * p + 6)
  return out
})
const loopText = computed(() => formatTime(loopLen.value, 1))

function apply(d: Drag) {
  if (!d.moved && Math.abs(d.lastX - d.x0) < START_PX) return
  if (!d.moved) {
    d.moved = true
    dragging.value = true
    transport.trimBegin()
    emit('drag', true)
  }
  const tg = d.alt ? [] : props.targets()
  const r = dragTrimHandle(d.orig, d.edge, (d.lastX - d.x0) / props.pps, {
    total: props.total,
    minLen: MIN_TRIM,
    targets: tg,
    threshold: d.alt ? 0 : SNAP_PX / props.pps,
  })
  transport.setTrim(r.start, r.end, d.edge)
  // Trim targets and the handle are in source seconds: the ruler's own scale.
  guideFor([d.edge === 'start' ? r.start : r.end], tg)
}
function finish(revert: boolean) {
  const d = drag
  if (!d) return
  drag = null
  if (raf) cancelAnimationFrame(raf)
  raf = 0
  if (!ld) window.removeEventListener('keydown', onEsc, true)
  clearSnapGuide()
  if (d.moved) {
    if (revert) transport.setTrim(d.orig.start, d.orig.end, d.edge)
    transport.trimEnd()
    dragging.value = false
    emit('drag', false)
  }
}
function release(d: { el: HTMLElement }, pid: number) {
  try {
    if (d.el.hasPointerCapture?.(pid)) d.el.releasePointerCapture(pid)
  } catch {
    /* already released */
  }
}

function down(e: PointerEvent, edge: Edge) {
  emit('select')
  if (drag || props.locked || (e.pointerType === 'mouse' && e.button !== 0)) return
  const el = e.currentTarget as HTMLElement
  el.focus({ preventScroll: true })
  try {
    el.setPointerCapture(e.pointerId)
  } catch {
    /* pointer already gone */
  }
  drag = { edge, pid: e.pointerId, el, x0: e.clientX, lastX: e.clientX, alt: e.altKey, moved: false, orig: { start: props.start, end: props.end } }
  window.addEventListener('keydown', onEsc, true)
  e.preventDefault()
}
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
  apply(d)
  release(d, e.pointerId)
  finish(false)
}
function cancel(e: PointerEvent) {
  const d = drag
  if (!d || e.pointerId !== d.pid) return
  release(d, e.pointerId)
  finish(true)
}
// Capture lost without up / cancel (the element went away, the browser took the pointer): keep what was done.
function lost(e: PointerEvent) {
  if (drag && e.pointerId === drag.pid) finish(false)
}
onBeforeUnmount(() => finish(false))

interface LoopDrag {
  pid: number
  el: HTMLElement
  x0: number
  lastX: number
  alt: boolean
  moved: boolean
  /** The length at drag start (the kept length when there was no loop), and what to restore on cancel. */
  orig: number
  origLoop: number | null
  origAuto: boolean
  kept: number
}
let ld: LoopDrag | null = null
let lraf = 0
const loopDragging = ref(false)
function loopApply(d: LoopDrag) {
  if (!d.moved && Math.abs(d.lastX - d.x0) < START_PX) return
  if (!d.moved) {
    d.moved = true
    loopDragging.value = true
    emit('drag', true)
  }
  const targets = d.alt ? [] : [...props.loopTargets(), ...passTargets(d.kept, MAX_LOOP_SECONDS)]
  const len = dragLoopLength(d.orig, (d.lastX - d.x0) / props.pps, { kept: d.kept, max: MAX_LOOP_SECONDS, targets, threshold: d.alt ? 0 : SNAP_PX / props.pps })
  transport.setLoopLength(len)
  // The loop's end is drawn at the trim start + its length.
  guideFor([len], targets, props.start)
}
function loopFinish(revert: boolean) {
  const d = ld
  if (!d) return
  ld = null
  if (lraf) cancelAnimationFrame(lraf)
  lraf = 0
  if (!drag) window.removeEventListener('keydown', onEsc, true)
  clearSnapGuide()
  if (d.moved) {
    if (revert) {
      transport.setLoopLength(d.origLoop)
      if (d.origAuto) transport.setLoopAuto(true)
    }
    loopDragging.value = false
    emit('drag', false)
  }
}
function loopDown(e: PointerEvent) {
  emit('select')
  if (ld || drag || props.locked || (e.pointerType === 'mouse' && e.button !== 0)) return
  const el = e.currentTarget as HTMLElement
  el.focus({ preventScroll: true })
  try {
    el.setPointerCapture(e.pointerId)
  } catch {
    /* pointer already gone */
  }
  ld = { pid: e.pointerId, el, x0: e.clientX, lastX: e.clientX, alt: e.altKey, moved: false, orig: loopLen.value, origLoop: props.loop, origAuto: videoTrim.loopAuto.value, kept: keptLen.value }
  window.addEventListener('keydown', onEsc, true)
  e.preventDefault()
}
function loopMove(e: PointerEvent) {
  const d = ld
  if (!d || e.pointerId !== d.pid) return
  d.lastX = e.clientX
  d.alt = e.altKey
  if (!lraf) {
    lraf = requestAnimationFrame(() => {
      lraf = 0
      if (ld) loopApply(ld)
    })
  }
}
function loopUp(e: PointerEvent) {
  const d = ld
  if (!d || e.pointerId !== d.pid) return
  d.lastX = e.clientX
  d.alt = e.altKey
  if (lraf) cancelAnimationFrame(lraf)
  lraf = 0
  loopApply(d)
  release(d, e.pointerId)
  loopFinish(false)
}
function loopCancel(e: PointerEvent) {
  const d = ld
  if (!d || e.pointerId !== d.pid) return
  release(d, e.pointerId)
  loopFinish(true)
}
function loopLost(e: PointerEvent) {
  if (ld && e.pointerId === ld.pid) loopFinish(false)
}
onBeforeUnmount(() => loopFinish(false))

// Escape during a drag (a handle or the loop grip) puts the values from its start back; the capture phase and stopPropagation keep the timeline's own Escape (deselect) out of it.
function onEsc(e: KeyboardEvent) {
  if (e.key !== 'Escape' || (!drag && !ld)) return
  e.preventDefault()
  e.stopPropagation()
  const d = drag
  const l = ld
  if (d) {
    finish(true)
    release(d, d.pid)
  }
  if (l) {
    loopFinish(true)
    release(l, l.pid)
  }
}
function loopKey(e: KeyboardEvent) {
  if (props.locked || e.ctrlKey || e.metaKey || e.altKey) return
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
  e.preventDefault()
  e.stopPropagation()
  emit('select')
  const step = (e.shiftKey ? 1 : 1 / 30) * (e.key === 'ArrowLeft' ? -1 : 1)
  transport.setLoopLength(dragLoopLength(loopLen.value, step, { kept: keptLen.value, max: MAX_LOOP_SECONDS }))
}

function key(e: KeyboardEvent, edge: Edge) {
  if (props.locked || e.ctrlKey || e.metaKey || e.altKey) return
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
  e.preventDefault()
  e.stopPropagation()
  emit('select')
  const step = (e.shiftKey ? 1 : 1 / 30) * (e.key === 'ArrowLeft' ? -1 : 1)
  const was = edge === 'start' ? videoTrim.start.value : videoTrim.end.value
  // GIF frames are longer than a nudge: widen the step until the handle really moves.
  for (let k = 1; k <= 8; k++) {
    const r = nudgeTrimHandle({ start: props.start, end: props.end }, edge, step * k, props.total, MIN_TRIM)
    transport.setTrim(r.start, r.end, edge)
    if ((edge === 'start' ? videoTrim.start.value : videoTrim.end.value) !== was) break
  }
}
function reset() {
  if (!props.locked) transport.resetTrim()
}
</script>

<template>
  <div
    class="absolute inset-y-1 rounded-md border bg-primary/25 text-foreground"
    :class="selected ? 'border-primary ring-1 ring-primary' : 'border-primary/60'"
    :style="{ left: `${left}px`, width: `${width}px`, height: `${height - 8}px` }"
    @pointerdown="emit('select')"
  >
    <ThumbStrip :thumbs="thumbs" :width="width" :height="height - 10" :pps="pps" :t0="start" />
    <div class="pointer-events-none absolute inset-y-0 flex items-center overflow-hidden text-[11px] font-medium" :style="{ left: `${grab * 0.6 + 6}px`, right: `${grab * 0.6 + 6}px` }">
      <span class="truncate" :title="label">{{ label }}</span>
    </div>
    <span
      v-if="dragging"
      class="pointer-events-none absolute left-1/2 top-1/2 z-[3] -translate-x-1/2 -translate-y-1/2 rounded bg-background/90 px-1.5 py-0.5 text-[10px] tabular-nums shadow-sm"
      aria-hidden="true"
    >
      {{ length }}
    </span>
    <div
      v-for="edge in (['start', 'end'] as const)"
      :key="edge"
      role="slider"
      tabindex="0"
      data-arrows
      class="group/h absolute inset-y-0 flex touch-none select-none items-stretch outline-none"
      :class="[edge === 'start' ? 'left-0 justify-start' : 'right-0 justify-end', locked ? 'cursor-not-allowed opacity-60' : 'cursor-ew-resize']"
      :style="{ width: `${grab}px` }"
      :aria-label="edge === 'start' ? 'Trim start' : 'Trim end'"
      aria-valuemin="0"
      :aria-valuemax="total.toFixed(2)"
      :aria-valuenow="(edge === 'start' ? start : end).toFixed(2)"
      :aria-valuetext="formatTime(edge === 'start' ? start : end, 1)"
      :aria-disabled="locked"
      @pointerdown="down($event, edge)"
      @pointermove="move"
      @pointerup="up"
      @pointercancel="cancel"
      @lostpointercapture="lost"
      @keydown="key($event, edge)"
      @dblclick.stop="reset"
    >
      <span
        class="flex w-2.5 items-center justify-center bg-primary group-hover/h:brightness-110 group-focus-visible/h:ring-2 group-focus-visible/h:ring-ring group-focus-visible/h:ring-inset"
        :class="edge === 'start' ? 'rounded-l-[5px]' : 'rounded-r-[5px]'"
      >
        <span class="h-3 w-px bg-primary-foreground/80" />
      </span>
    </div>
  </div>
  <div
    v-if="loopOn"
    class="absolute inset-y-1 overflow-hidden rounded-md border border-primary/40 bg-primary/10"
    :class="selected ? 'border-primary/70' : ''"
    :style="{ left: `${loopLeft}px`, width: `${loopWidth}px`, height: `${height - 8}px` }"
    @pointerdown="emit('select')"
  >
    <div v-if="dividers" class="pointer-events-none absolute inset-0" :style="dividers" />
    <Repeat v-for="x in icons" :key="x" class="pointer-events-none absolute top-1/2 size-3.5 -translate-y-1/2 text-primary/70" :style="{ left: `${x}px` }" />
  </div>
  <ElfTooltip>
    <ElfTooltipTrigger as-child>
      <div
        role="slider"
        tabindex="0"
        data-arrows
        class="group/l absolute inset-y-1 z-[21] flex touch-none select-none items-stretch outline-none"
        :class="[loopOn ? 'justify-end' : 'justify-start', locked ? 'cursor-not-allowed opacity-60' : 'cursor-ew-resize']"
        :style="{ left: `${handleLeft}px`, width: `${HANDLE_W}px`, height: `${height - 8}px` }"
        :aria-label="loopOn ? 'Video length' : 'Loop video: drag to extend'"
        :aria-valuemin="keptLen.toFixed(2)"
        :aria-valuemax="MAX_LOOP_SECONDS"
        :aria-valuenow="loopLen.toFixed(2)"
        :aria-valuetext="loopText"
        :aria-disabled="locked"
        @pointerdown="loopDown"
        @pointermove="loopMove"
        @pointerup="loopUp"
        @pointercancel="loopCancel"
        @lostpointercapture="loopLost"
        @keydown="loopKey"
        @dblclick.stop="transport.setLoopLength(null)"
      >
        <span
          class="flex items-center justify-center group-hover/l:brightness-110 group-focus-visible/l:ring-2 group-focus-visible/l:ring-ring group-focus-visible/l:ring-inset"
          :class="loopOn ? 'w-2.5 rounded-r-[5px] bg-primary/70' : 'w-2 rounded-[3px] border border-primary/60 bg-primary/30'"
        >
          <span class="h-3 w-px" :class="loopOn ? 'bg-primary-foreground/80' : 'bg-primary/80'" />
        </span>
        <span
          v-if="loopDragging"
          class="pointer-events-none absolute bottom-full right-0 z-[3] mb-0.5 rounded bg-background/90 px-1.5 py-0.5 text-[10px] tabular-nums shadow-sm"
          aria-hidden="true"
        >
          {{ loopText }}
        </span>
      </div>
    </ElfTooltipTrigger>
    <ElfTooltipContent>{{ loopOn ? 'Video length: drag to change, double-click to remove the loop' : 'Loop video: drag to extend' }}</ElfTooltipContent>
  </ElfTooltip>
</template>
