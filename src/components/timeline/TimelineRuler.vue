<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { moveEdge, moveRange, MIN_LOOP, type TimeRange } from '../../ascii/loopRange'
import { clearLoopRange, loopRange, setLoopRange, timelineDuration, transport } from '../../composables/useAudioTimeline'
import { usePointerDrag, type DragBase } from './usePointerDrag'
import { formatTime, fromRuler, snapValue, tickDecimals, tickSpacing, ticksInRange } from './timelineMath'

// Time ticks for the visible part of the timeline, plus scrubbing: pointer down / drag seeks (once per frame),
// arrow keys step (1/30 s, Shift 1 s); Shift+drag sets the loop range (a Shift+click clears it); its band has a handle on each end and drags whole. Emits nothing; it talks to the transport directly.
// `duration` is the length of the whole source (the ruler shows all of it); `origin` / `kept` the trimmed part in it.
const props = defineProps<{ pps: number; duration: number; width: number; visFrom: number; visTo: number; origin: number; kept: number; beats: number[] }>()

const lane = ref<HTMLElement | null>(null)
const spacing = computed(() => tickSpacing(props.pps))
const decimals = computed(() => tickDecimals(spacing.value.major))
const ticks = computed(() => {
  const { major, minor } = spacing.value
  return ticksInRange(props.visFrom / props.pps, Math.min(props.visTo / props.pps, props.duration), major, minor).map((t) => ({
    x: t.t * props.pps,
    major: t.major,
    label: t.major ? formatTime(t.t, decimals.value) : '',
  }))
})

// Beat ticks (engine seconds in `beats`, already limited to the visible kept range); none when too dense to read.
const beatXs = computed(() => {
  const b = props.beats
  if (b.length === 0) return []
  if (b.length > 1 && ((b[b.length - 1]! - b[0]!) / (b.length - 1)) * props.pps < 4) return []
  return b.map((t) => (props.origin + t) * props.pps)
})

// aria-valuenow follows the playhead by writing the attribute directly (no re-render of the ticks).
watch(
  () => transport.time.value,
  (t) => lane.value?.setAttribute('aria-valuenow', t.toFixed(2)),
  { flush: 'post' },
)

// Loop range gesture: the press point (engine seconds) and whether the pointer moved enough to count as a drag.
let loopFrom: number | null = null
let loopMoved = false
let downX = 0
const SNAP_PX = 8
const timeAt = (clientX: number) => {
  const el = lane.value
  return el && props.pps > 0 ? fromRuler((clientX - el.getBoundingClientRect().left) / props.pps, props.origin, props.kept) : 0
}
/** The time under the pointer, pulled to a beat or the playhead within SNAP_PX unless Alt is held. */
function loopTime(clientX: number, alt: boolean): number {
  const t = timeAt(clientX)
  if (alt) return t
  return snapValue(t, [...props.beats, transport.time.value], SNAP_PX / props.pps) ?? t
}
const loopBand = computed(() => {
  const r = loopRange.value
  return r ? { left: (props.origin + r.start) * props.pps, width: (r.end - r.start) * props.pps } : null
})

// Adjusting the range: an end handle moves that edge, the band moves it whole; Esc puts it back. Always computed from the range at the start.
type LoopPart = 'start' | 'end' | 'body'
interface LoopDrag extends DragBase {
  part: LoopPart
  orig: TimeRange
}
const { begin, move: dragMove, up: dragUp, cancel: dragCancel, lost: dragLost, active } = usePointerDrag<LoopDrag>({
  apply: (d) => {
    const max = timelineDuration.value
    const r = d.part === 'body' ? moveRange(d.orig, timeAt(d.lastX) - timeAt(d.x0), max) : moveEdge(d.orig, d.part, loopTime(d.lastX, d.alt), max)
    setLoopRange(r.start, r.end)
  },
  end: (d, revert) => {
    if (revert) setLoopRange(d.orig.start, d.orig.end)
  },
  afterUp: (d) => {
    if (!d.moved) transport.seek(timeAt(d.lastX))
  },
})
function bandDown(e: PointerEvent) {
  const r = loopRange.value
  if (!r || e.shiftKey || active() || (e.pointerType === 'mouse' && e.button !== 0)) return // Shift+press falls through to a new range
  const part = ((e.target as HTMLElement).dataset?.part as LoopPart | undefined) ?? 'body'
  if (part !== 'body') (e.target as HTMLElement).focus({ preventScroll: true })
  begin(e, e.currentTarget as HTMLElement, { part, orig: { ...r } })
  e.preventDefault()
  e.stopPropagation()
}
function handleKey(e: KeyboardEvent, part: 'start' | 'end') {
  const dir = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
  const r = loopRange.value
  if (!dir || !r) return
  e.preventDefault()
  e.stopPropagation()
  const n = moveEdge(r, part, r[part] + dir * (e.shiftKey ? 1 : 1 / 30), timelineDuration.value)
  setLoopRange(n.start, n.end)
}

let pid = -1
let lastX = 0
let lastAlt = false
let raf = 0
const seekAt = (clientX: number) => {
  const el = lane.value
  if (!el || props.pps <= 0) return
  const r = (clientX - el.getBoundingClientRect().left) / props.pps
  transport.seek(fromRuler(r, props.origin, props.kept))
}
function flush() {
  raf = 0
  if (loopFrom !== null) {
    if (loopMoved) setLoopRange(loopFrom, loopTime(lastX, lastAlt))
    return
  }
  seekAt(lastX)
}
function down(e: PointerEvent) {
  if (e.pointerType === 'mouse' && e.button !== 0) return
  const el = e.currentTarget as HTMLElement
  pid = e.pointerId
  lastX = e.clientX
  try {
    el.setPointerCapture(pid)
  } catch {
    /* already gone */
  }
  el.focus({ preventScroll: true })
  if (e.shiftKey && props.pps > 0) {
    loopFrom = loopTime(e.clientX, e.altKey)
    loopMoved = false
    downX = e.clientX
    lastAlt = e.altKey
    return
  }
  loopFrom = null
  seekAt(e.clientX)
}
function move(e: PointerEvent) {
  if (e.pointerId !== pid) return
  lastX = e.clientX
  lastAlt = e.altKey
  if (loopFrom !== null && !loopMoved && Math.abs(e.clientX - downX) >= 3) loopMoved = true
  if (!raf) raf = requestAnimationFrame(flush)
}
function end(e: PointerEvent) {
  if (e.pointerId !== pid) return
  if (raf) {
    cancelAnimationFrame(raf)
    raf = 0
    if (e.type === 'pointerup') {
      if (loopFrom !== null) {
        if (loopMoved) setLoopRange(loopFrom, loopTime(e.clientX, e.altKey))
      } else seekAt(e.clientX)
    }
  }
  if (loopFrom !== null && !loopMoved && e.type === 'pointerup') clearLoopRange()
  loopFrom = null
  const el = e.currentTarget as HTMLElement
  if (el.hasPointerCapture?.(pid)) el.releasePointerCapture(pid)
  pid = -1
}
function key(e: KeyboardEvent) {
  const step = e.shiftKey ? 1 : 1 / 30
  let t: number | null = null
  if (e.key === 'ArrowLeft') t = transport.time.value - step
  else if (e.key === 'ArrowRight') t = transport.time.value + step
  else if (e.key === 'Home') t = 0
  else if (e.key === 'End') t = props.kept
  if (t === null) return
  e.preventDefault()
  e.stopPropagation()
  transport.seek(Math.min(props.kept, Math.max(0, t)))
}
onBeforeUnmount(() => {
  if (raf) cancelAnimationFrame(raf)
  raf = 0
  pid = -1
  loopFrom = null
})
</script>

<template>
  <div
    ref="lane"
    class="relative h-full cursor-pointer touch-none select-none overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset"
    :style="{ width: `${width}px` }"
    role="slider"
    aria-label="Playhead"
    aria-valuemin="0"
    :aria-valuemax="kept.toFixed(2)"
    aria-valuenow="0"
    tabindex="0"
    @pointerdown="down"
    @pointermove="move"
    @pointerup="end"
    @pointercancel="end"
    @lostpointercapture="end"
    @keydown="key"
  >
    <div
      v-if="loopBand && loopRange"
      class="absolute inset-y-0 z-10 cursor-grab bg-primary/30"
      :style="{ left: `${loopBand.left}px`, width: `${loopBand.width}px` }"
      @pointerdown="bandDown"
      @pointermove="dragMove"
      @pointerup="dragUp"
      @pointercancel="dragCancel"
      @lostpointercapture="dragLost"
    >
      <div
        v-for="p in (['start', 'end'] as const)"
        :key="p"
        :data-part="p"
        class="absolute inset-y-0 flex w-2 cursor-ew-resize items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-ring/60 [&>i]:focus-visible:bg-primary"
        :class="p === 'start' ? '-left-1' : '-right-1'"
        role="slider"
        tabindex="0"
        :aria-label="p === 'start' ? 'Loop start' : 'Loop end'"
        :aria-valuenow="loopRange[p].toFixed(2)"
        :aria-valuemin="p === 'start' ? 0 : (loopRange.start + MIN_LOOP).toFixed(2)"
        :aria-valuemax="p === 'start' ? (loopRange.end - MIN_LOOP).toFixed(2) : timelineDuration.toFixed(2)"
        @keydown="handleKey($event, p)"
      >
        <i class="pointer-events-none h-3/5 w-0.5 rounded-full bg-primary/80" aria-hidden="true" />
      </div>
    </div>
    <div v-for="x in beatXs" :key="`b${x}`" class="pointer-events-none absolute bottom-0 h-[5px] w-px bg-track-fx" :style="{ left: `${x}px` }" aria-hidden="true" />
    <template v-for="t in ticks" :key="t.x">
      <div class="absolute bottom-0 w-px" :class="t.major ? 'h-2.5 bg-muted-foreground/60' : 'h-1.5 bg-border'" :style="{ left: `${t.x}px` }" />
      <span v-if="t.major" class="absolute top-1 translate-x-1 text-[10px] leading-3 tabular-nums text-muted-foreground" :style="{ left: `${t.x}px` }">{{ t.label }}</span>
    </template>
  </div>
</template>
